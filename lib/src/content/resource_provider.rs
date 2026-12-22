use futures_util::StreamExt;
use reqwest::Client;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;
use tokio::fs;
use tokio::io::{self, AsyncReadExt, AsyncWriteExt};
use tokio::sync::{Notify, OnceCell, RwLock};
use tokio::time::{timeout, Instant};

#[cfg(feature = "use_resource_tracking")]
use super::resource_download_tracking::ResourceDownloadTracking;
use crate::content::cache_file_name::cache_file_name;
use crate::content::semaphore_ext::CappedSemaphore;

// Append instead of replacing the extension so raw and derived downloads
// never share a staging file, even when their stems are identical.
fn temporary_path(dest: &Path) -> PathBuf {
    let mut path = dest.as_os_str().to_owned();
    path.push(".tmp");
    path.into()
}

/// Move a finished download into place. `write_all` returns before the write reaches the
/// filesystem: without the flush a reader can open a short file, and Godot crashes on it.
async fn publish(mut file: fs::File, tmp: &Path, dest: &Path) -> Result<(), String> {
    let result = match file.flush().await {
        Ok(()) => fs::rename(tmp, dest).await.map_err(|e| {
            format!(
                "Failed to rename file: {:?} from: {:?} to: {:?}",
                e, tmp, dest
            )
        }),
        Err(e) => Err(format!("File write error: {:?}", e)),
    };
    if result.is_err() {
        // The cache does not track staging files, so nothing else would free the space.
        let _ = fs::remove_file(tmp).await;
    }
    result
}

pub struct FileMetadata {
    file_size: i64,
    last_accessed: Instant,
}

pub struct ResourceProvider {
    cache_folder: PathBuf,
    existing_files: RwLock<HashMap<String, FileMetadata>>,
    max_cache_size: AtomicI64,
    downloaded_size: AtomicU64,
    pending_downloads: std::sync::Mutex<HashMap<String, Arc<Notify>>>,
    client: Client,
    initialized: OnceCell<()>,
    semaphore: Arc<CappedSemaphore>,
    low_priority_semaphore: Arc<CappedSemaphore>,
    #[cfg(feature = "use_resource_tracking")]
    download_tracking: Arc<ResourceDownloadTracking>,
}

const UPDATE_THRESHOLD: u64 = 1_024 * 1_024; // 1 MB threshold

// Asset-download timeouts (F-1 / RC-1). These bound *dead* connections without killing
// *slow-but-alive* downloads: on a constrained link a single legitimate asset was observed
// taking ~198s of wire time, so we deliberately set NO total-request timeout. Instead we
// bound (a) connection establishment, (b) time-to-first-response (headers), and (c) the
// idle gap between body chunks. A stalled/half-open connection now surfaces as `Err`
// (→ the GLTF container reaches FinishedWithError) instead of hanging forever.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(30);
const IDLE_CHUNK_TIMEOUT: Duration = Duration::from_secs(30);
const KEEP_ALIVE: Duration = Duration::from_secs(10);
const DOWNLOAD_ATTEMPTS: u32 = 3;
const RETRY_BACKOFF: Duration = Duration::from_secs(2);

/// When a download last received bytes, in ms on `traffic_clock()` plus one; 0 before any did.
static LAST_TRAFFIC_MS: AtomicU64 = AtomicU64::new(0);

fn traffic_clock() -> u64 {
    static START: OnceLock<std::time::Instant> = OnceLock::new();
    START
        .get_or_init(std::time::Instant::now)
        .elapsed()
        .as_millis() as u64
        + 1
}

/// A download received bytes: the network is there, however slow.
fn note_traffic() {
    LAST_TRAFFIC_MS.store(traffic_clock(), Ordering::Relaxed);
}

/// Milliseconds since a download last received bytes, or -1 before any did. Read by the
/// connection monitor: a probe that times out while bytes keep arriving is a slow link.
pub fn last_traffic_age_ms() -> i64 {
    match LAST_TRAFFIC_MS.load(Ordering::Relaxed) {
        0 => -1,
        last => traffic_clock().saturating_sub(last) as i64,
    }
}

/// Why one download attempt failed; `retry` when the network or a busy server was the
/// problem, not the file.
struct Failed {
    error: String,
    retry: bool,
}

impl Failed {
    fn network(error: String) -> Self {
        Self { error, retry: true }
    }

    fn fatal(error: String) -> Self {
        Self {
            error,
            retry: false,
        }
    }

    fn status(status: reqwest::StatusCode) -> Self {
        Self {
            error: format!("Failed to download file: {status:?}"),
            retry: status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS,
        }
    }
}

/// The `pending_downloads` entry of the fetch that owns a key. Released on drop, so a fetch
/// cancelled mid-download (a sibling failing in a `try_join_all`) still frees the key and wakes
/// its waiters.
struct PendingSlot<'a> {
    provider: &'a ResourceProvider,
    key: String,
}

impl Drop for PendingSlot<'_> {
    fn drop(&mut self) {
        self.provider.finish_pending_download(&self.key);
    }
}

/// Runs a download again after a timeout, a dropped connection or a busy server, so a short
/// cut or a congested link does not fail the asset. Each attempt holds the `lanes` only while it
/// runs: the backoff waits without keeping other files from downloading.
async fn with_retries<T, F>(
    url: &str,
    lanes: &[&CappedSemaphore],
    mut attempt: impl FnMut() -> F,
) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, Failed>>,
{
    let mut tries = 1;
    loop {
        let mut permits = Vec::with_capacity(lanes.len());
        for lane in lanes {
            permits.push(lane.acquire().await);
        }
        let result = attempt().await;
        drop(permits);
        match result {
            Err(failed) if failed.retry && tries < DOWNLOAD_ATTEMPTS => {
                tracing::debug!(
                    "Retrying {url} ({tries}/{DOWNLOAD_ATTEMPTS}): {}",
                    failed.error
                );
                tokio::time::sleep(RETRY_BACKOFF * tries).await;
                tries += 1;
            }
            result => return result.map_err(|failed| failed.error),
        }
    }
}

/// Base identity of a cache-folder file name — the key that ties every on-disk
/// form of an asset back to its content hash (or url-hash). CID hashes contain
/// no '.', and the hex of "hashed_{hex}" url-texture names never contains 'q':
///   - "{hash}-mobile.zip"         -> "{hash}"        (optimized asset pack)
///   - "{hash}.scn" / "{hash}.ext" -> "{hash}"        (runtime-processed forms)
///   - "{hash}-{16 hex}.opt.scn"   -> "{hash}"        (baked scene GLB, `scene_bake_key`)
///   - "hashed_{hex}_q{N}"         -> "hashed_{hex}"  (url-texture quality variant)
///   - anything else               -> unchanged
pub fn cache_file_base_name(file_name: &str) -> &str {
    if let Some(base) = file_name.strip_suffix("-mobile.zip") {
        return base;
    }
    let base = file_name.split('.').next().unwrap_or(file_name);
    if base.len() > 17 {
        let (head, tail) = base.split_at(base.len() - 17);
        if tail.starts_with('-') && tail[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
            return head;
        }
    }
    if let Some(hex_and_variant) = base.strip_prefix("hashed_") {
        if let Some(pos) = hex_and_variant.rfind("_q") {
            let digits = &hex_and_variant[pos + 2..];
            if pos > 0 && !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
                return &base[.."hashed_".len() + pos];
            }
        }
    }
    base
}

/// Sum of tracked sizes for entries whose file's base name (see
/// `cache_file_base_name`) is in `base_names`. Pure in-memory lookup.
fn size_for_base_names(
    existing_files: &HashMap<String, FileMetadata>,
    base_names: &HashSet<String>,
) -> i64 {
    existing_files
        .iter()
        .filter_map(|(file_path, metadata)| {
            let file_name = Path::new(file_path).file_name()?.to_str()?;
            base_names
                .contains(cache_file_base_name(file_name))
                .then_some(metadata.file_size)
        })
        .sum()
}

impl ResourceProvider {
    // Synchronous constructor that sets up the ResourceProvider
    pub fn new(
        cache_folder: &str,
        max_cache_size: i64,
        max_concurrent_downloads: usize,
        #[cfg(feature = "use_resource_tracking")] download_tracking: Arc<ResourceDownloadTracking>,
    ) -> Self {
        ResourceProvider {
            cache_folder: PathBuf::from(cache_folder),
            existing_files: RwLock::new(HashMap::new()),
            max_cache_size: AtomicI64::new(max_cache_size),
            pending_downloads: std::sync::Mutex::new(HashMap::new()),
            client: Client::builder()
                // reqwest sends no User-Agent by default; CDN bot protection
                // (e.g. arweave.net's CDN77) rate-limits UA-less clients to ~1
                // request per window, 403ing everything else (#1766).
                .user_agent(crate::USER_AGENT)
                .connect_timeout(CONNECT_TIMEOUT)
                // A pooled connection a network cut left dead is dropped instead of reused.
                .http2_keep_alive_interval(KEEP_ALIVE)
                .http2_keep_alive_timeout(KEEP_ALIVE)
                .build()
                .expect("Failed to build ResourceProvider HTTP client"),
            initialized: OnceCell::new(),
            semaphore: Arc::new(CappedSemaphore::new(max_concurrent_downloads)),
            low_priority_semaphore: Arc::new(CappedSemaphore::new(max_concurrent_downloads)),
            downloaded_size: AtomicU64::new(0),
            #[cfg(feature = "use_resource_tracking")]
            download_tracking,
        }
    }

    // Private asynchronous function to initialize the cache
    async fn initialize(&self) -> Result<(), io::Error> {
        let mut existing_files = self.existing_files.write().await;
        fs::create_dir_all(&self.cache_folder).await?;
        let dir = std::fs::read_dir(&self.cache_folder)?;
        for entry in dir {
            let entry = entry?;
            let file_type = entry.file_type()?;
            if file_type.is_file() {
                let file_path = entry.path();
                if file_path.extension().and_then(|ext| ext.to_str()) == Some("tmp") {
                    fs::remove_file(&file_path).await?;
                    continue;
                }
                let metadata = entry.metadata()?;
                let file_size = metadata.len() as i64;
                let file_path_str = file_path.to_str().unwrap().to_string();
                self.add_file(&mut existing_files, file_path_str, file_size)
                    .await;
            }
        }
        self.ensure_space_for(&mut existing_files, 0).await;
        Ok(())
    }

    async fn ensure_space_for(
        &self,
        existing_files: &mut HashMap<String, FileMetadata>,
        file_size: i64,
    ) {
        // If adding the new file exceeds the cache size, remove less used files
        let max_cache_size = self.max_cache_size.load(Ordering::SeqCst);
        while self.total_size(existing_files) + file_size > max_cache_size {
            if !self.remove_less_used(existing_files).await {
                break;
            }
        }
    }

    async fn add_file(
        &self,
        existing_files: &mut HashMap<String, FileMetadata>,
        file_path: String,
        file_size: i64,
    ) {
        let metadata = FileMetadata {
            file_size,
            last_accessed: Instant::now(),
        };
        existing_files.insert(file_path, metadata);
    }

    async fn remove_file(
        &self,
        existing_files: &mut HashMap<String, FileMetadata>,
        file_path: &str,
    ) -> Option<FileMetadata> {
        if let Some(metadata) = existing_files.remove(file_path) {
            let _ = fs::remove_file(file_path).await;
            Some(metadata)
        } else {
            None
        }
    }

    pub async fn delete_file(&self, file_path: &str) -> Option<FileMetadata> {
        let mut existing_files = self.existing_files.write().await;
        self.remove_file(&mut existing_files, file_path).await
    }

    /// Delete a file from the cache by its hash.
    /// Returns the metadata if the file was found and deleted.
    pub async fn delete_file_by_hash(&self, file_hash: &str) -> Option<FileMetadata> {
        let file_path = self.cache_folder.join(cache_file_name(file_hash).as_ref());
        let file_path = file_path.to_str().unwrap().to_string();
        self.delete_file(&file_path).await
    }

    /// Try to delete a file by hash, ignoring errors.
    /// Used for cleanup where files might be shared or already deleted.
    pub async fn try_delete_file_by_hash(&self, file_hash: &str) {
        let _ = self.delete_file_by_hash(file_hash).await;
    }

    fn total_size(&self, existing_files: &HashMap<String, FileMetadata>) -> i64 {
        existing_files
            .values()
            .map(|metadata| metadata.file_size)
            .sum()
    }

    async fn remove_less_used(&self, existing_files: &mut HashMap<String, FileMetadata>) -> bool {
        if let Some((file_path, _)) = existing_files
            .iter()
            .min_by_key(|(_, metadata)| metadata.last_accessed)
            .map(|(path, metadata)| (path.clone(), metadata))
        {
            self.remove_file(existing_files, &file_path).await;
            true
        } else {
            false
        }
    }

    fn touch_file(&self, existing_files: &mut HashMap<String, FileMetadata>, file_path: &str) {
        if let Some(metadata) = existing_files.get_mut(file_path) {
            metadata.last_accessed = Instant::now();
        }
    }

    /// Check if a remote file exists using a HEAD request.
    /// Returns Ok(true) if file exists (2xx response), Ok(false) if not found (404),
    /// or Err for other errors (network issues, server errors, etc.)
    pub async fn check_remote_file_exists(&self, url: &str) -> Result<bool, String> {
        tracing::debug!("[HTTP] HEAD {}", url);
        let response = timeout(RESPONSE_TIMEOUT, self.client.head(url).send())
            .await
            .map_err(|_| format!("Response timeout ({RESPONSE_TIMEOUT:?}): {url}"))?
            .map_err(|e| format!("HEAD request error: {:?}", e))?;

        let status = response.status();
        if status.is_success() {
            Ok(true)
        } else if status == reqwest::StatusCode::NOT_FOUND {
            Ok(false)
        } else {
            Err(format!(
                "Unexpected status checking file existence: {:?}",
                status
            ))
        }
    }

    async fn download_file(
        &self,
        url: &str,
        dest: &Path,
        #[cfg(feature = "use_resource_tracking")] file_hash: String,
    ) -> Result<(), Failed> {
        tracing::debug!("[HTTP] GET {}", url);
        let tmp_dest = temporary_path(dest);
        let response = timeout(RESPONSE_TIMEOUT, self.client.get(url).send())
            .await
            .map_err(|_| {
                Failed::network(format!("Response timeout ({RESPONSE_TIMEOUT:?}): {url}"))
            })?
            .map_err(|e| Failed::network(format!("Request error: {:?}", e)))?;

        #[cfg(feature = "use_resource_tracking")]
        self.download_tracking.start(file_hash.clone()).await;

        #[cfg(feature = "use_resource_tracking")]
        let mut current_size = 0;

        if !response.status().is_success() {
            return Err(Failed::status(response.status()));
        }

        let mut file = fs::File::create(&tmp_dest)
            .await
            .map_err(|e| Failed::fatal(format!("File creation error: {:?}", e)))?;
        let mut stream = response.bytes_stream();

        let mut accumulated_size = 0;

        while let Some(chunk) = timeout(IDLE_CHUNK_TIMEOUT, stream.next())
            .await
            .map_err(|_| {
                Failed::network(format!(
                    "Idle timeout ({IDLE_CHUNK_TIMEOUT:?}) while downloading {url}"
                ))
            })?
        {
            let chunk = chunk.map_err(|e| Failed::network(format!("Stream error: {:?}", e)))?;
            note_traffic();
            file.write_all(&chunk)
                .await
                .map_err(|e| Failed::fatal(format!("File write error: {:?}", e)))?;

            accumulated_size += chunk.len() as u64;
            if accumulated_size > UPDATE_THRESHOLD {
                self.downloaded_size
                    .fetch_add(accumulated_size, Ordering::Relaxed);
                #[cfg(feature = "use_resource_tracking")]
                {
                    current_size += accumulated_size;
                    self.download_tracking
                        .report_progress(file_hash.clone(), current_size)
                        .await;
                }
                accumulated_size = 0;
            }
        }

        if accumulated_size > 0 {
            self.downloaded_size
                .fetch_add(accumulated_size, Ordering::Relaxed);
            #[cfg(feature = "use_resource_tracking")]
            {
                current_size += accumulated_size;
                self.download_tracking
                    .report_progress(file_hash.clone(), current_size)
                    .await;
            }
        }

        publish(file, &tmp_dest, dest)
            .await
            .map_err(Failed::fatal)?;

        #[cfg(feature = "use_resource_tracking")]
        self.download_tracking.end(file_hash).await;

        Ok(())
    }

    async fn download_file_with_buffer(
        &self,
        url: &str,
        dest: &Path,
        #[cfg(feature = "use_resource_tracking")] file_hash: String,
    ) -> Result<Vec<u8>, Failed> {
        tracing::debug!("[HTTP] GET {}", url);
        let tmp_dest = temporary_path(dest);
        let response = timeout(RESPONSE_TIMEOUT, self.client.get(url).send())
            .await
            .map_err(|_| {
                Failed::network(format!("Response timeout ({RESPONSE_TIMEOUT:?}): {url}"))
            })?
            .map_err(|e| Failed::network(format!("Request error: {:?}", e)))?;

        if !response.status().is_success() {
            return Err(Failed::status(response.status()));
        }

        #[cfg(feature = "use_resource_tracking")]
        self.download_tracking.start(file_hash.clone()).await;
        #[cfg(feature = "use_resource_tracking")]
        let mut current_size = 0;

        let mut file = fs::File::create(&tmp_dest)
            .await
            .map_err(|e| Failed::fatal(format!("File creation error: {:?}", e)))?;
        let mut stream = response.bytes_stream();
        let mut buffer = Vec::new();

        let mut accumulated_size = 0;

        while let Some(chunk) = timeout(IDLE_CHUNK_TIMEOUT, stream.next())
            .await
            .map_err(|_| {
                Failed::network(format!(
                    "Idle timeout ({IDLE_CHUNK_TIMEOUT:?}) while downloading {url}"
                ))
            })?
        {
            let chunk = chunk.map_err(|e| Failed::network(format!("Stream error: {:?}", e)))?;
            note_traffic();
            file.write_all(&chunk)
                .await
                .map_err(|e| Failed::fatal(format!("File write error: {:?}", e)))?;
            buffer.extend_from_slice(&chunk);

            accumulated_size += chunk.len() as u64;
            if accumulated_size > UPDATE_THRESHOLD {
                self.downloaded_size
                    .fetch_add(accumulated_size, Ordering::Relaxed);
                #[cfg(feature = "use_resource_tracking")]
                {
                    current_size += accumulated_size;
                    self.download_tracking
                        .report_progress(file_hash.clone(), current_size)
                        .await;
                }
                accumulated_size = 0;
            }
        }

        if accumulated_size > 0 {
            self.downloaded_size
                .fetch_add(accumulated_size, Ordering::Relaxed);
            #[cfg(feature = "use_resource_tracking")]
            {
                current_size += accumulated_size;
                self.download_tracking
                    .report_progress(file_hash.clone(), current_size)
                    .await;
            }
        }

        publish(file, &tmp_dest, dest)
            .await
            .map_err(Failed::fatal)?;

        #[cfg(feature = "use_resource_tracking")]
        self.download_tracking.end(file_hash.clone()).await;

        Ok(buffer)
    }

    async fn ensure_initialized(&self) -> Result<(), String> {
        self.initialized
            .get_or_try_init(|| async { self.initialize().await.map_err(|e| e.to_string()) })
            .await
            .map(|_| ())
    }

    /// Cache hit for a caller that only needs the file on disk: refresh the LRU
    /// entry and confirm the file is still there. `handle_existing_file` used to
    /// serve these callers too, reading the whole file into a `Vec` that was
    /// dropped on the spot — ~900 files per warm Genesis Plaza load, and every
    /// bundle-extracted asset takes this path.
    async fn touch_existing_file(&self, absolute_file_path: &String) -> Result<(), String> {
        {
            let mut existing_files = self.existing_files.write().await;
            self.touch_file(&mut existing_files, absolute_file_path);
        }
        tokio::fs::metadata(absolute_file_path)
            .await
            .map(|_| ())
            .map_err(|e| format!("Failed to stat cached file: {:?}", e))
    }

    async fn handle_existing_file(&self, absolute_file_path: &String) -> Result<Vec<u8>, String> {
        let mut existing_files = self.existing_files.write().await;
        self.touch_file(&mut existing_files, absolute_file_path);

        let mut file = fs::File::open(absolute_file_path)
            .await
            .map_err(|e| format!("Failed to open file: {:?}", e))?;
        let mut buffer = Vec::new();
        file.read_to_end(&mut buffer)
            .await
            .map_err(|e| format!("Failed to read file: {:?}", e))?;
        Ok(buffer)
    }

    /// Each critical section is one insert or remove, so a panic elsewhere cannot leave the map
    /// half-changed: a poisoned lock is still safe to use, and every later download needs it.
    fn pending(&self) -> MutexGuard<'_, HashMap<String, Arc<Notify>>> {
        self.pending_downloads
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Claims `file_hash` for this fetch (`Some`), or waits for the fetch that holds it (`None`).
    async fn handle_pending_download(
        &self,
        file_hash: &String,
        absolute_file_path: &String,
    ) -> Result<Option<PendingSlot<'_>>, String> {
        let notify;
        let notified;
        {
            let mut pending_downloads = self.pending();
            match pending_downloads.get(file_hash) {
                Some(owner) => notify = owner.clone(),
                None => {
                    pending_downloads.insert(file_hash.clone(), Arc::new(Notify::new()));
                    return Ok(Some(PendingSlot {
                        provider: self,
                        key: file_hash.clone(),
                    }));
                }
            }
            // Registered before the lock goes: a download that finishes in between still wakes it.
            notified = notify.notified();
        }
        notified.await;

        let existing_files = self.existing_files.read().await;
        if existing_files.contains_key(absolute_file_path) {
            Ok(None)
        } else {
            Err("File not found after waiting".to_string())
        }
    }

    /// Reserve `key` in `pending_downloads` for a file that is being produced
    /// locally (extracted from a bundle) rather than downloaded, so a
    /// concurrent `fetch_resource` for the same key waits for it instead of
    /// downloading a second copy. Returns `false` when the key is already
    /// pending — the caller must then leave that file to whoever holds it.
    /// Pair with `end_local_install`, AFTER `register_local_file` (waiters
    /// check `existing_files` when woken).
    pub async fn begin_local_install(&self, key: &str) -> bool {
        let mut pending_downloads = self.pending();
        if pending_downloads.contains_key(key) {
            return false;
        }
        pending_downloads.insert(key.to_string(), Arc::new(Notify::new()));
        true
    }

    /// Release a `begin_local_install` reservation and wake its waiters.
    pub async fn end_local_install(&self, key: &str) {
        self.finish_pending_download(key);
    }

    /// Release the `pending_downloads` slot for `file_hash`: remove the entry and wake any
    /// waiters. A slot left behind poisons the hash: its waiters, and every later fetch of it,
    /// hang (RC-2 / F-2).
    fn finish_pending_download(&self, file_hash: &str) {
        let mut pending_downloads = self.pending();
        if let Some(notify) = pending_downloads.remove(file_hash) {
            notify.notify_waiters();
        }
    }

    pub async fn file_exists(&self, file_hash: &str) -> bool {
        let existing_files = self.existing_files.read().await;
        let absolute_file_path = self.cache_folder.join(cache_file_name(file_hash).as_ref());
        let absolute_file_path = absolute_file_path.to_str().unwrap().to_string();
        existing_files.contains_key(&absolute_file_path)
    }

    /// Check if a file exists in the cache by full path.
    pub async fn file_exists_by_path(&self, file_path: &str) -> bool {
        let existing_files = self.existing_files.read().await;
        existing_files.contains_key(file_path)
    }

    /// Touch a file to update its last_access time for LRU (async version).
    pub async fn touch_file_async(&self, file_path: &str) {
        let mut existing_files = self.existing_files.write().await;
        if let Some(metadata) = existing_files.get_mut(file_path) {
            metadata.last_accessed = Instant::now();
        }
    }

    pub async fn store_file(&self, file_hash: &str, bytes: &[u8]) -> Result<(), String> {
        self.ensure_initialized().await?;
        let absolute_file_path = self.cache_folder.join(cache_file_name(file_hash).as_ref());

        // Write the bytes to a temporary file first
        let tmp_dest = temporary_path(&absolute_file_path);
        let mut file = fs::File::create(&tmp_dest)
            .await
            .map_err(|e| format!("File creation error: {:?}", e))?;
        file.write_all(bytes)
            .await
            .map_err(|e| format!("File write error: {:?}", e))?;
        publish(file, &tmp_dest, &absolute_file_path).await?;

        // Update the cache map
        let file_size = bytes.len() as i64;
        let mut existing_files = self.existing_files.write().await;
        self.ensure_space_for(&mut existing_files, file_size).await;
        self.add_file(
            &mut existing_files,
            absolute_file_path.to_str().unwrap().to_string(),
            file_size,
        )
        .await;

        Ok(())
    }

    /// Register a locally-created file in the cache (not downloaded).
    /// This is used for files created by the application (e.g., processed GLTF scenes).
    /// The file must already exist on disk.
    pub async fn register_local_file(&self, file_path: &str, file_size: i64) {
        if self.ensure_initialized().await.is_err() {
            return;
        }

        let mut existing_files = self.existing_files.write().await;

        // Don't register if already tracked
        if existing_files.contains_key(file_path) {
            self.touch_file(&mut existing_files, file_path);
            return;
        }

        self.ensure_space_for(&mut existing_files, file_size).await;
        self.add_file(&mut existing_files, file_path.to_string(), file_size)
            .await;
    }

    pub async fn fetch_resource(
        &self,
        url: String,
        file_hash: String,
        absolute_file_path: String,
    ) -> Result<(), String> {
        self.ensure_initialized().await?;

        let slot = self
            .handle_pending_download(&file_hash, &absolute_file_path)
            .await?;

        // Run the fallible download/cache work, then ALWAYS release the pending-download
        // slot below — success or failure — so a failed download can't poison the hash (F-2).
        let result: Result<(), String> = async {
            if tokio::fs::metadata(&absolute_file_path).await.is_err() {
                with_retries(&url, &[&self.semaphore], || {
                    self.download_file(
                        &url,
                        Path::new(&absolute_file_path),
                        #[cfg(feature = "use_resource_tracking")]
                        file_hash.clone(),
                    )
                })
                .await?;

                let metadata = tokio::fs::metadata(&absolute_file_path)
                    .await
                    .map_err(|e| format!("Failed to get metadata: {:?}", e))?;
                let file_size = metadata.len() as i64;

                let mut existing_files = self.existing_files.write().await;
                self.ensure_space_for(&mut existing_files, file_size).await;
                self.add_file(&mut existing_files, absolute_file_path.clone(), file_size)
                    .await;
            } else {
                tracing::debug!("Cache hit for {}: {}", file_hash, absolute_file_path);
                self.touch_existing_file(&absolute_file_path).await?;
            }
            Ok(())
        }
        .await;

        drop(slot);

        result
    }

    /// Fetch a resource with low priority. Low-priority downloads must acquire both
    /// the main semaphore and the low-priority semaphore, allowing the system to
    /// throttle them independently (e.g., limit wearable downloads during scene loading).
    pub async fn fetch_resource_low_priority(
        &self,
        url: String,
        file_hash: String,
        absolute_file_path: String,
    ) -> Result<(), String> {
        self.ensure_initialized().await?;

        let slot = self
            .handle_pending_download(&file_hash, &absolute_file_path)
            .await?;

        // Always release the pending-download slot below, success or failure (F-2).
        let result: Result<(), String> = async {
            if tokio::fs::metadata(&absolute_file_path).await.is_err() {
                let lanes = [&*self.low_priority_semaphore, &*self.semaphore];
                with_retries(&url, &lanes, || {
                    self.download_file(
                        &url,
                        Path::new(&absolute_file_path),
                        #[cfg(feature = "use_resource_tracking")]
                        file_hash.clone(),
                    )
                })
                .await?;

                let metadata = tokio::fs::metadata(&absolute_file_path)
                    .await
                    .map_err(|e| format!("Failed to get metadata: {:?}", e))?;
                let file_size = metadata.len() as i64;

                let mut existing_files = self.existing_files.write().await;
                self.ensure_space_for(&mut existing_files, file_size).await;
                self.add_file(&mut existing_files, absolute_file_path.clone(), file_size)
                    .await;
            } else {
                tracing::debug!("Cache hit for {}: {}", file_hash, absolute_file_path);
                self.touch_existing_file(&absolute_file_path).await?;
            }
            Ok(())
        }
        .await;

        drop(slot);

        result
    }

    // Method to fetch resource and wait for the data
    pub async fn fetch_resource_with_data(
        &self,
        url: &str,
        file_hash: &String,
        absolute_file_path: &String,
    ) -> Result<Vec<u8>, String> {
        self.ensure_initialized().await?;

        let slot = self
            .handle_pending_download(file_hash, absolute_file_path)
            .await?;

        // Always release the pending-download slot below, success or failure (F-2).
        let result: Result<Vec<u8>, String> = async {
            if tokio::fs::metadata(&absolute_file_path).await.is_err() {
                let data = with_retries(url, &[&self.semaphore], || {
                    self.download_file_with_buffer(
                        url,
                        Path::new(absolute_file_path),
                        #[cfg(feature = "use_resource_tracking")]
                        file_hash.clone(),
                    )
                })
                .await?;
                let metadata = tokio::fs::metadata(absolute_file_path)
                    .await
                    .map_err(|e| format!("Failed to get metadata: {:?}", e))?;
                let file_size = metadata.len() as i64;
                let mut existing_files = self.existing_files.write().await;
                self.ensure_space_for(&mut existing_files, file_size).await;
                self.add_file(&mut existing_files, absolute_file_path.clone(), file_size)
                    .await;
                Ok(data)
            } else {
                self.handle_existing_file(absolute_file_path).await
            }
        }
        .await;

        drop(slot);

        result
    }

    // Method to clear the cache and delete all files from the file system
    pub async fn clear(&self) {
        if let Err(e) = self.ensure_initialized().await {
            tracing::error!(
                "ResourceProvider::clear failed to initialize cache folder: {}",
                e
            );
            return;
        }

        let mut existing_files = self.existing_files.write().await;
        let file_paths: Vec<String> = existing_files.keys().cloned().collect();
        for file_path in file_paths {
            self.remove_file(&mut existing_files, &file_path).await;
        }
    }

    pub fn consume_download_size(&self) -> u64 {
        self.downloaded_size.swap(0, Ordering::AcqRel)
    }

    // Method to change the number of concurrent downloads
    pub fn set_max_concurrent_downloads(&self, max: usize) {
        self.semaphore.set_permits(max)
    }

    // Method to change the number of concurrent low-priority downloads
    pub fn set_max_low_priority_downloads(&self, max: usize) {
        self.low_priority_semaphore.set_permits(max)
    }

    // Method to change the max cache size
    pub fn set_max_cache_size(&self, size: i64) {
        self.max_cache_size.store(size, Ordering::SeqCst);
    }

    pub fn get_cache_total_size(&self) -> i64 {
        let existing_files = self.existing_files.blocking_read();
        self.total_size(&existing_files)
    }

    /// Sum of tracked cache-file sizes whose base name (see
    /// `cache_file_base_name`) is in `base_names`. Reads the in-memory
    /// metadata only — no disk I/O — so, like `get_cache_total_size`, the
    /// value converges as downloads land. Call from outside the tokio
    /// runtime (e.g. the Godot main thread).
    pub fn get_cache_size_for_base_names(&self, base_names: &HashSet<String>) -> i64 {
        let existing_files = self.existing_files.blocking_read();
        size_for_base_names(&existing_files, base_names)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::future::join_all;
    use tokio::io::Result;

    fn empty_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn publish_moves_the_whole_file() {
        let dir = empty_dir("publish-whole");
        let (tmp, dest) = (dir.join("a.tmp"), dir.join("a"));
        let bytes: Vec<u8> = (0..1 << 20).map(|i| i as u8).collect();

        let mut file = fs::File::create(&tmp).await.unwrap();
        file.write_all(&bytes).await.unwrap();
        publish(file, &tmp, &dest).await.unwrap();
        assert!(std::fs::read(&dest).unwrap() == bytes);
        assert!(!tmp.exists());

        std::fs::remove_dir_all(dir).unwrap();
    }

    /// The reader of a FIFO leaves mid-write, so the write fails only after `write_all`
    /// returned `Ok`. `publish` has to wait for it and keep the broken file out of the cache.
    #[cfg(unix)]
    #[tokio::test]
    async fn publish_waits_for_the_pending_write() {
        let dir = empty_dir("publish-pending");
        let (tmp, dest) = (dir.join("a.tmp"), dir.join("a"));
        let status = std::process::Command::new("mkfifo").arg(&tmp).status();
        assert!(status.unwrap().success());
        let fifo = tmp.clone();
        let reader = std::thread::spawn(move || drop(std::fs::File::open(fifo).unwrap()));

        let mut file = fs::File::create(&tmp).await.unwrap();
        file.write_all(&vec![0; 1 << 20]).await.unwrap();
        assert!(publish(file, &tmp, &dest).await.is_err());
        assert!(!dest.exists());
        assert!(!tmp.exists());

        reader.join().unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn raw_and_derived_staging_files_are_distinct() {
        assert_ne!(
            temporary_path(Path::new("model-mobile")),
            temporary_path(Path::new("model-mobile.zip"))
        );
    }

    #[test]
    fn test_cache_file_base_name() {
        // Raw download, processed form, optimized pack — same base.
        assert_eq!(cache_file_base_name("bafkreiabc"), "bafkreiabc");
        assert_eq!(cache_file_base_name("bafkreiabc.scn"), "bafkreiabc");
        assert_eq!(cache_file_base_name("bafkreiabc-mobile.zip"), "bafkreiabc");
        assert_eq!(
            cache_file_base_name("bafkreiabc-0123456789abcdef.opt.scn"),
            "bafkreiabc"
        );
        assert_eq!(cache_file_base_name("bafkreiabc.opt.scn"), "bafkreiabc");
        assert_eq!(
            cache_file_base_name("bafkreiabc-0123456789abcdeg.scn"),
            "bafkreiabc-0123456789abcdeg"
        );
        assert_eq!(cache_file_base_name("Qm123.png"), "Qm123");
        // Url-texture quality variants collapse onto the base url-hash.
        assert_eq!(cache_file_base_name("hashed_a1b2c3"), "hashed_a1b2c3");
        assert_eq!(cache_file_base_name("hashed_a1b2c3_q2"), "hashed_a1b2c3");
        assert_eq!(cache_file_base_name("hashed_a1b2c3_q12"), "hashed_a1b2c3");
        // Not quality suffixes: no digits / empty hex.
        assert_eq!(cache_file_base_name("hashed_a1b2_qx"), "hashed_a1b2_qx");
        assert_eq!(cache_file_base_name("hashed__q2"), "hashed__q2");
    }

    #[test]
    fn test_size_for_base_names() {
        let mut files: HashMap<String, FileMetadata> = HashMap::new();
        for (path, size) in [
            ("/cache/bafkhash1", 10),
            ("/cache/bafkhash1.scn", 20),
            ("/cache/bafkhash1-mobile.zip", 40),
            ("/cache/bafkhash2", 100), // not requested
            ("/cache/hashed_abc123", 3),
            ("/cache/hashed_abc123_q2", 7),
            ("/cache/hashed_ffff_q1", 1000), // not requested
        ] {
            files.insert(
                path.to_string(),
                FileMetadata {
                    file_size: size,
                    last_accessed: Instant::now(),
                },
            );
        }
        let wanted: HashSet<String> = ["bafkhash1", "hashed_abc123"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(size_for_base_names(&files, &wanted), 10 + 20 + 40 + 3 + 7);
        assert_eq!(size_for_base_names(&files, &HashSet::new()), 0);
    }

    async fn setup_cache_folder(path: &str) -> Result<()> {
        if tokio::fs::metadata(path).await.is_err() {
            tokio::fs::create_dir_all(path).await?;
        }
        Ok(())
    }

    /// Spawn an ephemeral localhost HTTP server that returns a fixed image body for any GET.
    /// Replaces the old dependency on the public `httpbin.org` service, which made this test
    /// flake whenever that service returned a transient 5xx. `ResourceProvider` keys cached
    /// entries by the caller-supplied file hash (it never hashes the bytes), so an arbitrary
    /// non-empty body is a valid stand-in for the image.
    async fn spawn_fake_image_server() -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        const BODY: &[u8] = b"\x89PNG\r\n\x1a\n--fake-image-bytes-for-resource-provider-test--";

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral test server");
        let addr = listener.local_addr().expect("read local addr");

        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    // Read and discard the request; we serve the same body regardless.
                    let mut buf = [0u8; 1024];
                    let _ = socket.read(&mut buf).await;
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        BODY.len()
                    );
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.write_all(BODY).await;
                    let _ = socket.flush().await;
                });
            }
        });

        format!("http://{}/image.png", addr)
    }

    /// Spawn a localhost server that answers every GET with `500 Internal Server Error`, so
    /// `download_file` fails deterministically (used by the F-2 pending-slot-leak test).
    async fn spawn_failing_server() -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral failing server");
        let addr = listener.local_addr().expect("read local addr");

        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = socket.read(&mut buf).await;
                    let head = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.flush().await;
                });
            }
        });

        format!("http://{}/fail.bin", addr)
    }

    /// F-2 regression: a failed download must release its `pending_downloads` slot, otherwise
    /// the hash is poisoned forever — duplicate waiters hang and even retries can never
    /// succeed (RC-2). Before the fix, the retry below would block indefinitely.
    #[tokio::test]
    async fn test_failed_download_releases_pending_slot() {
        let fail_url = spawn_failing_server().await;

        let dir = std::env::temp_dir().join(format!("dcl-rp-f2-test-{}", std::process::id()));
        let path = dir.to_str().expect("temp dir path is valid utf-8");
        setup_cache_folder(path)
            .await
            .expect("Failed to create cache folder");

        #[cfg(feature = "use_resource_tracking")]
        let resource_download_tracking = Arc::new(ResourceDownloadTracking::new());

        let provider = Arc::new(ResourceProvider::new(
            path,
            1024 * 1024,
            2,
            #[cfg(feature = "use_resource_tracking")]
            resource_download_tracking.clone(),
        ));
        provider.clear().await;

        let file_hash = "bafkreibmrvrdgqthfrvehyell552sk7ivuas2ozzjdmlojbzttqlcrxiya".to_string();
        let absolute_file_path = format!("{}/{}", path, file_hash);

        // First attempt fails (server 500).
        let first = provider
            .fetch_resource(
                fail_url.clone(),
                file_hash.clone(),
                absolute_file_path.clone(),
            )
            .await;
        assert!(first.is_err(), "expected the 500 download to fail");

        // The pending-download slot must have been released, not leaked.
        {
            let pending = provider.pending();
            assert!(
                !pending.contains_key(&file_hash),
                "failed download leaked its pending_downloads entry (hash poisoned)"
            );
        }

        // A retry against a working server must now succeed (proves the hash isn't poisoned
        // and no waiter is stranded). This would hang forever before the fix.
        let good_url = spawn_fake_image_server().await;
        provider
            .fetch_resource(good_url, file_hash.clone(), absolute_file_path.clone())
            .await
            .expect("retry after a failed download should succeed, not hang");

        provider.clear().await;
        let _ = tokio::fs::remove_dir_all(path).await;
    }

    #[test]
    fn traffic_counts_from_the_moment_it_arrives() {
        note_traffic();
        let age = last_traffic_age_ms();
        assert!((0..1000).contains(&age), "{age}");
    }

    #[tokio::test]
    async fn a_cancelled_download_does_not_leave_its_file_pending() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind silent server");
        let silent_url = format!("http://{}/never.bin", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((socket, _)) = listener.accept().await {
                held.push(socket);
            }
        });

        let dir = std::env::temp_dir().join(format!("dcl-rp-cancel-test-{}", std::process::id()));
        let path = dir.to_str().expect("temp dir path is valid utf-8");
        setup_cache_folder(path)
            .await
            .expect("Failed to create cache folder");
        let provider = ResourceProvider::new(
            path,
            1024 * 1024,
            2,
            #[cfg(feature = "use_resource_tracking")]
            Arc::new(ResourceDownloadTracking::new()),
        );
        let file_hash = "bafkreicancelleddownloadtestfile".to_string();
        let absolute_file_path = format!("{}/{}", path, file_hash);

        let cancelled = tokio::time::timeout(
            Duration::from_millis(300),
            provider.fetch_resource(silent_url, file_hash.clone(), absolute_file_path.clone()),
        )
        .await;
        assert!(cancelled.is_err(), "the silent server never answers");
        assert!(!provider.pending().contains_key(&file_hash));

        provider
            .fetch_resource(
                spawn_fake_image_server().await,
                file_hash,
                absolute_file_path,
            )
            .await
            .expect("a later fetch of the same file downloads it");
        let _ = tokio::fs::remove_dir_all(path).await;
    }

    #[tokio::test]
    async fn a_download_is_tried_again_after_a_network_failure_only() {
        let lane = CappedSemaphore::new(1);
        let lanes = [&lane];
        let calls = std::cell::Cell::new(0);
        let failed_once = Notify::new();
        let flaky = with_retries("url", &lanes, || {
            calls.set(calls.get() + 1);
            let call = calls.get();
            let failed_once = &failed_once;
            async move {
                match call {
                    1 => {
                        failed_once.notify_one();
                        Err(Failed::status(reqwest::StatusCode::BAD_GATEWAY))
                    }
                    _ => Ok(call),
                }
            }
        });
        let other_file = async {
            failed_once.notified().await;
            timeout(RETRY_BACKOFF / 2, lane.acquire()).await.is_ok()
        };
        let (flaky, lane_was_free) = tokio::join!(flaky, other_file);
        assert_eq!(flaky, Ok(2));
        assert!(lane_was_free, "the backoff does not hold the download lane");

        calls.set(0);
        let missing: std::result::Result<(), String> = with_retries("url", &[], || {
            calls.set(calls.get() + 1);
            async { Err(Failed::status(reqwest::StatusCode::NOT_FOUND)) }
        })
        .await;
        assert!(missing.is_err());
        assert_eq!(calls.get(), 1);
    }

    /// Arweave images must download through arweave.net's CDN bot protection
    /// (which 403s clients without a User-Agent — issue #1766).
    ///
    /// #[ignore]: hits the public arweave.net gateway, so running it in default
    /// CI would make unrelated PRs flaky on gateway outages / rate-limits on
    /// shared runner egress IPs (the sibling httpbin tests were replaced with
    /// a localhost server for this exact reason). Manual repro for #1766:
    ///   cargo test --release -- --ignored test_arweave_download_with_user_agent
    #[ignore]
    #[tokio::test]
    async fn test_arweave_download_with_user_agent() {
        let dir = std::env::temp_dir().join(format!("dcl-rp-arweave-test-{}", std::process::id()));
        let path = dir.to_str().expect("temp dir path is valid utf-8");
        setup_cache_folder(path)
            .await
            .expect("Failed to create cache folder");

        #[cfg(feature = "use_resource_tracking")]
        let resource_download_tracking = Arc::new(ResourceDownloadTracking::new());

        let provider = ResourceProvider::new(
            path,
            1024 * 1024 * 100,
            2,
            #[cfg(feature = "use_resource_tracking")]
            resource_download_tracking,
        );

        let url = "https://2ijy24lhsmfwf3sjzeza7dz45xq5n27wtwgcs4xiruge4nxxayha.arweave.net/0hONcWeTC2LuSckyD4887eHW6_adjCly6I0MTjb3Bg4";
        let file_hash = "arweave_test_tx".to_string();
        let absolute_file_path = format!("{}/{}", path, file_hash);
        let data = provider
            .fetch_resource_with_data(url, &file_hash, &absolute_file_path)
            .await
            .expect("arweave fetch failed");

        // JPEG magic bytes (starts_with fails cleanly instead of slicing a short body)
        assert!(
            data.starts_with(&[0xFF, 0xD8, 0xFF]),
            "expected JPEG magic bytes, got only {} bytes",
            data.len()
        );

        provider.clear().await;
        let _ = tokio::fs::remove_dir_all(path).await;
    }

    #[tokio::test]
    async fn test_fetch_resource_or_wait() {
        // Serve the image bytes from localhost instead of the public httpbin.org service,
        // which made this test flake on its transient 5xx responses.
        let base_url = spawn_fake_image_server().await;

        // Unique cache dir per process so a leftover dir from a previous or parallel run can't
        // change behavior (the old hardcoded "./cache" was shared and polluted the repo dir).
        let dir =
            std::env::temp_dir().join(format!("dcl-resource-provider-test-{}", std::process::id()));
        let path = dir.to_str().expect("temp dir path is valid utf-8");
        let max_cache_size = 1024 * 1024 * 1024; // Set the cache size to 1 GB

        setup_cache_folder(path)
            .await
            .expect("Failed to create cache folder");

        #[cfg(feature = "use_resource_tracking")]
        let resource_download_tracking = Arc::new(ResourceDownloadTracking::new());

        let provider = Arc::new(ResourceProvider::new(
            path,
            max_cache_size,
            2,
            #[cfg(feature = "use_resource_tracking")]
            resource_download_tracking.clone(),
        ));
        provider.clear().await;

        let files_to_download = vec![
            (
                base_url.clone(),
                "bafkreibmrvrdgqthfrvehyell552sk7ivuas2ozzjdmlojbzttqlcrxiya",
            ),
            (
                base_url.clone(),
                "bafkreic4osvzsjzyqutwjxt2xmyd4hjrwukrxzclvixke3putyrihggmam",
            ),
            (
                base_url.clone(),
                "bafkreibhjuitdcu3jwu7khjcg2fo6xf2h3hilnfv4liy4p5h2olxj6tcce",
            ),
        ];

        // Create a vector to hold the handles of the spawned tasks
        let handles: Vec<_> = files_to_download
            .clone()
            .into_iter()
            .map(|(url, file_hash)| {
                let url = url.to_string();
                let file_hash = file_hash.to_string();
                let absolute_file_path = format!("{}/{}", path, file_hash);

                let provider_clone = provider.clone();
                tokio::spawn(async move {
                    provider_clone
                        .fetch_resource(url, file_hash, absolute_file_path)
                        .await
                        .expect("Failed to fetch resource");
                })
            })
            .collect();

        // Await all the handles, surfacing any panicked download task instead of letting
        // join_all swallow the JoinError (which would resurface as a confusing assertion below).
        for result in join_all(handles).await {
            result.expect("download task panicked");
        }

        // Extract file hashes from the files_to_download vector
        let file_hashes: Vec<_> = files_to_download
            .iter()
            .map(|(_, file_hash)| *file_hash)
            .collect();

        // Check if all files have been downloaded
        for file_hash in file_hashes {
            let absolute_file_path = format!("{}/{}", path, file_hash);
            let existing_files = provider.existing_files.read().await;
            assert!(existing_files.contains_key(&absolute_file_path));
        }

        {
            let mut existing_files = provider.existing_files.write().await;
            provider.remove_less_used(&mut existing_files).await;
            assert!(existing_files.len() == 2);
        }

        {
            provider.clear().await;
            let existing_files = provider.existing_files.read().await;
            assert!(provider.total_size(&existing_files) == 0);
            assert!(existing_files.is_empty());
        }

        let _ = tokio::fs::remove_dir_all(path).await;
    }
}
