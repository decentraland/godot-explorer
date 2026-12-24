use crate::utils::infer_mime;

use super::{
    cache_file_name::cache_file_path, content_provider::ContentProviderContext,
    packed_array::PackedByteArrayFromVec, thread_safety::GodotSingleThreadSafety,
};
use godot::{
    builtin::{GString, PackedByteArray, Variant, Vector2i},
    classes::{
        image::CompressMode, image::Format as GodotFormat, image::UsedChannels,
        portable_compressed_texture_2d, AnimatedTexture, DirAccess, Image, ImageTexture,
        PortableCompressedTexture2D, Resource, ResourceLoader, ResourceSaver, Texture2D,
    },
    global::Error,
    meta::ToGodot,
    obj::Gd,
    prelude::*,
};
use image::{codecs::gif::GifDecoder, codecs::webp::WebPDecoder, AnimationDecoder};
use std::io::Cursor;
use std::sync::Once;

/// Creates a valid 2x2 magenta placeholder texture.
/// This ensures the GPU has valid texture data to work with, preventing crashes
/// caused by empty textures with invalid GPU resources.
fn create_placeholder_texture() -> Gd<Texture2D> {
    // Create a 2x2 RGBA image with magenta pixels (standard "missing texture" color)
    let magenta: [u8; 4] = [255, 0, 255, 255]; // RGBA
    let pixels: Vec<u8> = magenta.repeat(4); // 2x2 = 4 pixels
    let packed_pixels = PackedByteArray::from_vec(&pixels);

    if let Some(image) = Image::create_from_data(2, 2, false, GodotFormat::RGBA8, &packed_pixels) {
        if let Some(texture) = ImageTexture::create_from_image(&image) {
            return texture.upcast();
        }
    }

    // This should never happen, but if it does, log and return empty texture as last resort
    tracing::error!("Failed to create placeholder texture - this is a critical error");
    ImageTexture::new_gd().upcast()
}

/// Gets the fallback texture for unsupported image formats.
/// Loads from res://assets/image_not_supported.png (Godot caches loaded resources internally).
/// If loading fails, creates a valid 2x2 magenta placeholder to prevent GPU crashes.
fn get_fallback_texture() -> Gd<Texture2D> {
    let mut loader = ResourceLoader::singleton();
    if let Some(resource) = loader.load("res://assets/image_not_supported.png") {
        if let Ok(texture) = resource.try_cast::<Texture2D>() {
            return texture;
        }
    }
    // Create a valid placeholder texture instead of an empty one
    // Empty ImageTexture::new_gd() can cause GPU crashes on Android due to invalid resources
    tracing::warn!("Failed to load fallback texture from res://assets/image_not_supported.png, using placeholder");
    create_placeholder_texture()
}

/// Creates a TextureEntry using the fallback texture for unsupported formats.
/// Creates a valid 2x2 image with pixel data to ensure GPU resources are valid.
fn create_fallback_texture_entry() -> Gd<TextureEntry> {
    let texture = get_fallback_texture();

    // Create a valid 2x2 image with actual pixel data (magenta)
    // This prevents GPU crashes from empty images on mobile devices
    let magenta: [u8; 4] = [255, 0, 255, 255]; // RGBA
    let pixels: Vec<u8> = magenta.repeat(4); // 2x2 = 4 pixels
    let packed_pixels = PackedByteArray::from_vec(&pixels);

    let image = Image::create_from_data(2, 2, false, GodotFormat::RGBA8, &packed_pixels)
        .unwrap_or_else(Image::new_gd);
    let original_size = Vector2i::new(2, 2);

    Gd::from_init_fn(|_base| TextureEntry {
        image,
        texture,
        original_size,
        failed: true,
    })
}

#[derive(GodotClass)]
#[class(init, base=RefCounted)]
pub struct TextureEntry {
    #[var(pub)]
    pub image: Gd<Image>,
    #[var(pub)]
    pub texture: Gd<Texture2D>,
    #[var(pub)]
    pub original_size: Vector2i,
    /// True when this entry holds the fallback texture because decoding failed
    /// or the format is unsupported. Callers should treat the texture as a placeholder.
    #[var(pub)]
    pub failed: bool,
}

/// Decodes a GIF and creates an AnimatedTexture with compressed frames.
/// Returns (texture as Texture2D, original_size, first_frame_image)
fn decode_gif_to_animated_texture(
    bytes: &[u8],
    max_size: i32,
) -> Result<(Gd<Texture2D>, Vector2i, Gd<Image>), String> {
    let cursor = Cursor::new(bytes);
    let decoder =
        GifDecoder::new(cursor).map_err(|e| format!("Failed to create GIF decoder: {}", e))?;

    let frames: Vec<_> = decoder
        .into_frames()
        .collect_frames()
        .map_err(|e| format!("Failed to decode GIF frames: {}", e))?;

    if frames.is_empty() {
        return Err("GIF has no frames".to_string());
    }

    let frame_count = frames.len().min(256) as i32; // AnimatedTexture max is 256 frames
    let mut animated_texture = AnimatedTexture::new_gd();
    animated_texture.set_frames(frame_count);

    let mut original_size = Vector2i::ZERO;
    let mut first_frame_image: Option<Gd<Image>> = None;

    for (i, frame) in frames.into_iter().take(256).enumerate() {
        let delay = frame.delay();
        let (numerator, denominator) = delay.numer_denom_ms();
        let duration_secs = (numerator as f32) / (denominator as f32) / 1000.0;
        // Minimum duration of 0.01s to avoid issues
        let duration_secs = duration_secs.max(0.01);

        let rgba_image = frame.into_buffer();
        let width = rgba_image.width() as i32;
        let height = rgba_image.height() as i32;

        if i == 0 {
            original_size = Vector2i::new(width, height);
        }

        let raw_pixels = rgba_image.into_raw();
        let pixels = PackedByteArray::from_vec(&raw_pixels);

        let mut image = Image::create_from_data(width, height, false, GodotFormat::RGBA8, &pixels)
            .ok_or_else(|| format!("Failed to create Godot Image for GIF frame {}", i))?;

        // Store the first frame image before any modifications
        if i == 0 {
            first_frame_image = Some(image.clone());
        }

        // Create texture for this frame (compressed on mobile)
        let frame_texture: Gd<Texture2D> =
            if std::env::consts::OS == "ios" || std::env::consts::OS == "android" {
                create_compressed_texture(&mut image, max_size)
            } else {
                resize_image(&mut image, max_size);
                ImageTexture::create_from_image(&image)
                    .ok_or_else(|| format!("Failed to create ImageTexture for GIF frame {}", i))?
                    .upcast()
            };

        animated_texture.set_frame_texture(i as i32, &frame_texture);
        animated_texture.set_frame_duration(i as i32, duration_secs);
    }

    let first_frame = first_frame_image.ok_or("Failed to capture first frame")?;
    // Upcast AnimatedTexture to Texture2D so it can be stored in TextureEntry
    Ok((animated_texture.upcast(), original_size, first_frame))
}

/// Decodes an animated WebP and creates an AnimatedTexture with compressed frames.
/// Returns (texture as Texture2D, original_size, first_frame_image)
fn decode_animated_webp_to_texture(
    bytes: &[u8],
    max_size: i32,
) -> Result<(Gd<Texture2D>, Vector2i, Gd<Image>), String> {
    let cursor = Cursor::new(bytes);
    let decoder =
        WebPDecoder::new(cursor).map_err(|e| format!("Failed to create WebP decoder: {}", e))?;

    let frames: Vec<_> = decoder
        .into_frames()
        .collect_frames()
        .map_err(|e| format!("Failed to decode WebP frames: {}", e))?;

    if frames.is_empty() {
        return Err("Animated WebP has no frames".to_string());
    }

    let frame_count = frames.len().min(256) as i32; // AnimatedTexture max is 256 frames
    let mut animated_texture = AnimatedTexture::new_gd();
    animated_texture.set_frames(frame_count);

    let mut original_size = Vector2i::ZERO;
    let mut first_frame_image: Option<Gd<Image>> = None;

    for (i, frame) in frames.into_iter().take(256).enumerate() {
        let delay = frame.delay();
        let (numerator, denominator) = delay.numer_denom_ms();
        let duration_secs = (numerator as f32) / (denominator as f32) / 1000.0;
        // Minimum duration of 0.01s to avoid issues
        let duration_secs = duration_secs.max(0.01);

        let rgba_image = frame.into_buffer();
        let width = rgba_image.width() as i32;
        let height = rgba_image.height() as i32;

        if i == 0 {
            original_size = Vector2i::new(width, height);
        }

        let raw_pixels = rgba_image.into_raw();
        let pixels = PackedByteArray::from_vec(&raw_pixels);

        let mut image = Image::create_from_data(width, height, false, GodotFormat::RGBA8, &pixels)
            .ok_or_else(|| format!("Failed to create Godot Image for WebP frame {}", i))?;

        // Store the first frame image before any modifications
        if i == 0 {
            first_frame_image = Some(image.clone());
        }

        // Create texture for this frame (compressed on mobile)
        let frame_texture: Gd<Texture2D> =
            if std::env::consts::OS == "ios" || std::env::consts::OS == "android" {
                create_compressed_texture(&mut image, max_size)
            } else {
                resize_image(&mut image, max_size);
                ImageTexture::create_from_image(&image)
                    .ok_or_else(|| format!("Failed to create ImageTexture for WebP frame {}", i))?
                    .upcast()
            };

        animated_texture.set_frame_texture(i as i32, &frame_texture);
        animated_texture.set_frame_duration(i as i32, duration_secs);
    }

    let first_frame = first_frame_image.ok_or("Failed to capture first frame")?;
    // Upcast AnimatedTexture to Texture2D so it can be stored in TextureEntry
    Ok((animated_texture.upcast(), original_size, first_frame))
}

/// Drops a cached image that cannot be decoded. Not `DirAccess`: on Android it opens absolute
/// paths through JNI, which crashes on the content threads (GODOT-EXPLORER-3AD).
fn discard_cached_file(path: &str) {
    let _ = std::fs::remove_file(path);
}

/// Loads an image into a TextureEntry (image + texture).
///
/// `compress`: on mobile, ETC2-compress the image for VRAM savings. Pass false
/// when only the raw pixels (`TextureEntry.image`) are consumed and the texture
/// is never rendered — compressing would be pure waste (extra CPU + a PCT2 held
/// in memory for nothing) and leaves `image` in a format that rejects
/// resize/convert/mipmaps (the avatar-impostor upload path).
pub async fn load_image_texture(
    url: String,
    file_hash: String,
    ctx: ContentProviderContext,
    compress: bool,
) -> Result<Option<Variant>, anyhow::Error> {
    let absolute_file_path = cache_file_path(&ctx.content_folder, &file_hash);
    let bytes_vec = ctx
        .resource_provider
        .fetch_resource_with_data(&url, &file_hash, &absolute_file_path)
        .await
        .map_err(anyhow::Error::msg)?;

    if bytes_vec.is_empty() {
        return Err(anyhow::Error::msg("Empty texture data"));
    }

    let _thread_safe_check = GodotSingleThreadSafety::acquire_owned(&ctx)
        .await
        .ok_or(anyhow::Error::msg("Failed trying to get thread-safe check"))?;

    // Check for formats that need special handling
    // AVIF: Not supported - use fallback texture (no pure Rust decoder available yet)
    if infer_mime::is_avif(&bytes_vec) {
        tracing::warn!("Unsupported image format: AVIF ({}), using fallback", url);
        discard_cached_file(&absolute_file_path);
        return Ok(Some(create_fallback_texture_entry().to_variant()));
    }

    // HEIC: Not supported - use fallback texture
    if infer_mime::is_heic(&bytes_vec) {
        tracing::warn!("Unsupported image format: HEIC ({}), using fallback", url);
        discard_cached_file(&absolute_file_path);
        return Ok(Some(create_fallback_texture_entry().to_variant()));
    }
    // GIF: Decode and create AnimatedTexture with compressed frames
    if infer_mime::is_gif(&bytes_vec) {
        tracing::debug!("Decoding GIF animation using Rust image crate: {}", url);
        let max_size = ctx.texture_quality.to_max_size();

        let (mut texture, original_size, image) =
            match decode_gif_to_animated_texture(&bytes_vec, max_size) {
                Ok(result) => result,
                Err(e) => {
                    tracing::warn!("Failed to decode GIF ({}): {}, using fallback", url, e);
                    discard_cached_file(&absolute_file_path);
                    return Ok(Some(create_fallback_texture_entry().to_variant()));
                }
            };

        texture.set_name(&GString::from(&url));

        let texture_entry = Gd::from_init_fn(|_base| TextureEntry {
            image,
            texture,
            original_size,
            failed: false,
        });

        return Ok(Some(texture_entry.to_variant()));
    }

    // Animated WebP: Decode using Rust image crate (Godot only supports static WebP)
    if infer_mime::is_animated_webp(&bytes_vec) {
        tracing::debug!("Decoding animated WebP using Rust image crate: {}", url);
        let max_size = ctx.texture_quality.to_max_size();

        let (mut texture, original_size, image) =
            match decode_animated_webp_to_texture(&bytes_vec, max_size) {
                Ok(result) => result,
                Err(e) => {
                    tracing::warn!(
                        "Failed to decode animated WebP ({}): {}, using fallback",
                        url,
                        e
                    );
                    discard_cached_file(&absolute_file_path);
                    return Ok(Some(create_fallback_texture_entry().to_variant()));
                }
            };

        texture.set_name(&GString::from(&url));

        let texture_entry = Gd::from_init_fn(|_base| TextureEntry {
            image,
            texture,
            original_size,
            failed: false,
        });

        return Ok(Some(texture_entry.to_variant()));
    }

    let bytes = PackedByteArray::from_vec(&bytes_vec);

    let mut image = Image::new_gd();
    // Static WebP is handled by Godot's native loader below
    let err = if infer_mime::is_png(&bytes_vec) {
        image.load_png_from_buffer(&bytes)
    } else if infer_mime::is_jpeg(&bytes_vec) || infer_mime::is_jpeg2000(&bytes_vec) {
        image.load_jpg_from_buffer(&bytes)
    } else if infer_mime::is_webp(&bytes_vec) {
        image.load_webp_from_buffer(&bytes)
    } else if infer_mime::is_tga(&bytes_vec) {
        image.load_tga_from_buffer(&bytes)
    } else if infer_mime::is_ktx(&bytes_vec) {
        image.load_ktx_from_buffer(&PackedByteArray::from(
            infer_mime::ktx2_keep_srgb_bytes(&bytes_vec).as_ref(),
        ))
    } else if infer_mime::is_bmp(&bytes_vec) {
        image.load_bmp_from_buffer(&bytes)
    } else if infer_mime::is_svg(&bytes_vec) {
        image.load_svg_from_buffer(&bytes)
    } else {
        // Unknown format - use fallback texture
        let format_hint = if bytes_vec.len() >= 4 {
            format!(
                "magic bytes: {:02x} {:02x} {:02x} {:02x}",
                bytes_vec[0], bytes_vec[1], bytes_vec[2], bytes_vec[3]
            )
        } else {
            "insufficient data".to_string()
        };
        tracing::warn!(
            "Unknown/unsupported image format ({}) for {}, using fallback",
            format_hint,
            url
        );
        discard_cached_file(&absolute_file_path);
        return Ok(Some(create_fallback_texture_entry().to_variant()));
    };

    if err != Error::OK {
        let err_code = err.to_variant().to::<i32>();
        tracing::warn!(
            "Error loading texture {}: error code {}, using fallback",
            absolute_file_path,
            err_code
        );
        discard_cached_file(&absolute_file_path);
        return Ok(Some(create_fallback_texture_entry().to_variant()));
    }

    let original_size = image.get_size();

    let max_size = ctx.texture_quality.to_max_size();
    let mut texture: Gd<Texture2D> = if !compress {
        // compress=false means: the caller only reads the raw `image` pixels and
        // nothing ever renders this `texture` (avatar body snapshots: the
        // impostor copies the pixels into its own TextureArray). So we skip
        // building a real texture entirely — no VRAM, no compression. If a
        // future caller does render it, they'll see magenta pixels: build a
        // real texture here instead.
        create_placeholder_texture()
    } else if std::env::consts::OS == "ios" || std::env::consts::OS == "android" {
        create_compressed_texture(&mut image, max_size)
    } else {
        resize_image(&mut image, max_size);
        let texture = ImageTexture::create_from_image(&image.clone()).ok_or(anyhow::Error::msg(
            format!("Error creating texture from image {}", absolute_file_path),
        ))?;
        texture.upcast()
    };

    texture.set_name(&GString::from(&url));

    let texture_entry = Gd::from_init_fn(|_base| TextureEntry {
        image,
        texture,
        original_size,
        failed: false,
    });

    Ok(Some(texture_entry.to_variant()))
}

/// Pads image dimensions to multiples of 4 for ETC2 compression compatibility.
/// ETC2 operates on 4x4 pixel blocks and requires dimensions divisible by 4.
fn pad_image_to_multiple_of_4(image: &mut Gd<Image>) -> bool {
    let w = image.get_width();
    let h = image.get_height();
    let pw = ((w + 3) / 4) * 4;
    let ph = ((h + 3) / 4) * 4;
    if w != pw || h != ph {
        image.resize(pw, ph);
        true
    } else {
        false
    }
}

fn is_etc2_format(format: godot::classes::image::Format) -> bool {
    use godot::classes::image::Format;
    matches!(
        format,
        Format::ETC2_R11
            | Format::ETC2_R11S
            | Format::ETC2_RG11
            | Format::ETC2_RG11S
            | Format::ETC2_RGB8
            | Format::ETC2_RGBA8
            | Format::ETC2_RGB8A1
    )
}

/// Resize to the pixel budget, pad to a multiple of 4 and ETC2-compress
/// `image` in place. Shared by the GLB bake, the standalone texture bake and
/// the runtime mobile path so all three produce the same bytes for the same
/// source.
///
/// Godot's `detect_used_channels` reports `R`/`RG` for maps whose other
/// channels are all zero (typical ORM/HRM maps with metallic = 0), and etcpak
/// then emits `ETC2_R11`/`ETC2_RG11` — 8 bpp, twice the size of `ETC2_RGB8`
/// for no visual gain in a BaseMaterial3D. Force RGB for those.
pub fn prepare_etc2_image(image: &mut Gd<Image>, max_size: i32) {
    resize_image(image, max_size);
    // The KTX2 loader hands back whatever the device transcodes to; ETC2 that
    // fits passes through, the rest (ASTC/BPTC) decodes to RGBA8 first.
    if image.is_compressed() {
        if is_etc2_format(image.get_format()) {
            return;
        }
        if image.decompress() != Error::OK {
            tracing::warn!("Failed to decompress {:?} image", image.get_format());
            return;
        }
    }
    pad_image_to_multiple_of_4(image);

    let detected = image.detect_used_channels();
    let channels = if detected == UsedChannels::R || detected == UsedChannels::RG {
        UsedChannels::RGB
    } else {
        detected
    };

    let result = image.compress_from_channels(CompressMode::ETC2, channels);
    if result != Error::OK {
        tracing::warn!(
            "ETC2 compression failed ({}x{}, channels {:?}, error {:?}), using uncompressed texture",
            image.get_width(),
            image.get_height(),
            channels,
            result
        );
    }
}

/// Creates a texture from a compressed image, resizing if needed.
/// Uses ETC2 compression for better memory usage on mobile platforms.
///
/// The ETC2 image is wrapped in a `PortableCompressedTexture2D` with
/// `set_keep_compressed_buffer(true)`. PCT2 ships its compressed CPU
/// buffer verbatim through `save_node_as_scene`, bypassing the GPU
/// readback that `ImageTexture::create_from_image` triggers on the
/// asset-server's llvmpipe stack — that readback corrupts the ETC2
/// bytes, so every mesh material baked into the optimized `.scn`
/// shipped from prod renders as per-allocation noise on device (every
/// mesh surface looks like static). PCT2 round-trips cleanly under
/// `--rendering-driver opengl3` once the DCL Godot fork's PCT2
/// serialization fix is in (PR decentraland/godotengine#14, merged
/// 2026-06-03 as `4.6.2.stable.gh.9ee6af7ab`). Older fork binaries
/// (`stable.gh.7e5bfa428` and earlier) ship PCT2 with no compressed
/// buffer and would render magenta on device — confirm the container's
/// `decentraland.godot.client.x86_64 --version` is `gh.9ee6af7ab` or
/// newer before deploying.
///
/// Falls back to uncompressed texture if compression fails.
pub fn create_compressed_texture(image: &mut Gd<Image>, max_size: i32) -> Gd<Texture2D> {
    assert_pct2_serialization_ok();
    prepare_etc2_image(image, max_size);

    let mut pct2 = PortableCompressedTexture2D::new_gd();
    pct2.set_keep_compressed_buffer(true);
    pct2.create_from_image(
        &*image,
        portable_compressed_texture_2d::CompressionMode::ETC2,
    );
    if pct2.get_width() == 0 || pct2.get_height() == 0 {
        tracing::warn!(
            "Failed to create PCT2 from image ({}x{}), using placeholder",
            image.get_width(),
            image.get_height()
        );
        return create_placeholder_texture();
    }
    pct2.upcast()
}

/// Hard cap on any single dimension, regardless of pixel budget.
/// Keeps us safely under common GPU `MAX_TEXTURE_SIZE` limits on mobile.
const MAX_TEXTURE_DIMENSION: i32 = 4096;

/// Downscale `image` (preserving aspect ratio) so that:
///   - total pixels <= `max_size * max_size`, AND
///   - neither dimension exceeds `MAX_TEXTURE_DIMENSION`.
///
/// Returns true if the image was resized.
pub fn resize_image(image: &mut Gd<Image>, max_size: i32) -> bool {
    let w = image.get_width();
    let h = image.get_height();
    if w <= 0 || h <= 0 || max_size <= 0 {
        return false;
    }

    let max_pixels = (max_size as i64) * (max_size as i64);
    let cur_pixels = (w as i64) * (h as i64);

    let over_pixel_budget = cur_pixels > max_pixels;
    let over_dim_cap = w > MAX_TEXTURE_DIMENSION || h > MAX_TEXTURE_DIMENSION;
    if !over_pixel_budget && !over_dim_cap {
        return false;
    }

    let scale_pixels = if over_pixel_budget {
        (max_pixels as f64 / cur_pixels as f64).sqrt()
    } else {
        1.0
    };
    let scale_dim = (MAX_TEXTURE_DIMENSION as f64 / w as f64)
        .min(MAX_TEXTURE_DIMENSION as f64 / h as f64)
        .min(1.0);
    let scale = scale_pixels.min(scale_dim);

    // floor to guarantee new_w * new_h <= max_pixels and new dims <= cap
    let new_w = ((w as f64 * scale).floor() as i32).max(1);
    let new_h = ((h as f64 * scale).floor() as i32).max(1);

    // Image::resize rejects compressed formats, and KTX2 loads already transcoded.
    if image.is_compressed() && image.decompress() != Error::OK {
        tracing::warn!("Failed to decompress {:?} image", image.get_format());
        return false;
    }
    image.resize(new_w, new_h);
    tracing::debug!("Resize! {}x{} to {}x{}", w, h, new_w, new_h);
    true
}

/// First-call self-test for the PCT2 serialization path used by
/// `create_compressed_texture`. The DCL Godot fork's
/// `PortableCompressedTexture2D` is broken on binaries older than
/// `4.6.2.stable.gh.9ee6af7ab` (PR decentraland/godotengine#14, merged
/// 2026-06-03) — `_set_data` is a no-op there, so a saved `.scn`'s PCT2
/// reload returns `null` from `get_image()` and every mesh material
/// renders magenta on device. Without this assertion, an asset-server
/// image regression silently bakes thousands of broken `.scn` files.
///
/// The self-test packs a tiny ETC2-compressed PCT2 to a `.res` on disk,
/// reloads it, and checks `get_image()` returns the expected dimensions.
/// `panic!` on failure — every baked asset would be broken anyway, so
/// failing fast at startup is strictly better than shipping the bake.
fn assert_pct2_serialization_ok() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // 4x4 RGBA8 (ETC2's block size) — smallest valid input
        let pixels = PackedByteArray::from_vec(&[255u8; 4 * 4 * 4]);
        let Some(mut img) = Image::create_from_data(4, 4, false, GodotFormat::RGBA8, &pixels)
        else {
            tracing::warn!("[pct2-selfcheck] failed to build probe image; skipping");
            return;
        };
        if img.compress(CompressMode::ETC2) != Error::OK {
            tracing::warn!("[pct2-selfcheck] ETC2 compress failed on probe image; skipping");
            return;
        }
        let mut pct2 = PortableCompressedTexture2D::new_gd();
        pct2.set_keep_compressed_buffer(true);
        pct2.create_from_image(&img, portable_compressed_texture_2d::CompressionMode::ETC2);
        let probe_path = "user://_pct2_selfcheck.res";
        let save_err = ResourceSaver::singleton()
            .save_ex(&pct2.clone().upcast::<Resource>())
            .path(probe_path)
            .done();
        if save_err != Error::OK {
            tracing::warn!(
                "[pct2-selfcheck] ResourceSaver.save failed ({:?}); skipping",
                save_err
            );
            return;
        }
        let reloaded = ResourceLoader::singleton()
            .load(probe_path)
            .and_then(|r| r.try_cast::<PortableCompressedTexture2D>().ok());
        let _ = DirAccess::remove_absolute(probe_path);
        let Some(reloaded) = reloaded else {
            panic!(
                "[pct2-selfcheck] PCT2 reload returned null — fork binary missing \
                 the PortableCompressedTexture2D serialization fix (PR \
                 decentraland/godotengine#14). Upgrade the asset-server's Godot \
                 binary to 4.6.2.stable.gh.9ee6af7ab or newer."
            );
        };
        if reloaded.get_image().is_none() || reloaded.get_width() != 4 || reloaded.get_height() != 4
        {
            panic!(
                "[pct2-selfcheck] PCT2.get_image() returned null after reload — \
                 fork binary is missing the PortableCompressedTexture2D \
                 serialization fix (PR decentraland/godotengine#14). Upgrade \
                 the asset-server's Godot binary to 4.6.2.stable.gh.9ee6af7ab \
                 or newer."
            );
        }
        tracing::info!("[pct2-selfcheck] PortableCompressedTexture2D round-trip OK");
    });
}
