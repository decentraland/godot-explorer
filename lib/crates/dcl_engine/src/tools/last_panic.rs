use std::sync::Mutex;

static LAST_PANIC: Mutex<Option<String>> = Mutex::new(None);

/// Chains onto the current panic hook (install after the core's logging hook) and remembers
/// the latest panic, so a scene killed by the lock it poisoned can report what panicked. One
/// slot for the whole process: the thread name shows when the panic was another thread's.
pub fn install_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let message = payload
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| payload.downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "unknown panic payload".to_string());
        let location = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "unknown location".to_string());
        let thread = std::thread::current();
        let thread = thread.name().unwrap_or("unnamed thread");
        if let Ok(mut last) = LAST_PANIC.lock() {
            *last = Some(format!("[{thread}] {message} @ {location}"));
        }
        previous(info);
    }));
}

pub fn take() -> Option<String> {
    LAST_PANIC.lock().ok().and_then(|mut last| last.take())
}
