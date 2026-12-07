//! Scene media: the native video and audio players behind `VideoPlayer` and `AudioStream`.

pub mod native_player;

use godot::classes::AudioServer;
use godot::obj::Singleton;

use crate::app::audio_settings::MIN_VOLUME_DB;

/// The level a native player plays at: the Master and Scene bus gains x the component's own
/// volume. Native players bypass Godot's mixer, so the buses' level is applied here: the
/// player's volume settings (it matches Unity) and the loading and leave-world ducking alike.
pub fn native_effective_volume(muted: bool, own_volume: f32) -> f32 {
    if muted {
        return 0.0;
    }
    bus_gain("Master") * bus_gain("Scene") * own_volume
}

fn bus_gain(bus: &str) -> f32 {
    let server = AudioServer::singleton();
    let index = server.get_bus_index(bus);
    if index < 0 {
        return 1.0;
    }
    db_to_gain(server.get_bus_volume_db(index))
}

/// A bus volume as linear amplitude, the inverse of `audio_settings::percentage_to_db`; its
/// floor is silence.
fn db_to_gain(db: f32) -> f32 {
    if db <= MIN_VOLUME_DB {
        0.0
    } else {
        10f32.powf(db / 20.0)
    }
}

/// Play and pause commands closer than this are held back and applied once the window passes: a
/// scene toggling rapidly otherwise upsets the native player.
pub const PLAY_PAUSE_DEBOUNCE_MS: u64 = 100;

/// What a debounced play/pause does at `now`.
#[derive(Debug, PartialEq, Eq)]
pub enum Debounce {
    /// Apply now.
    Apply,
    /// Keep it pending until the window passes.
    Hold,
}

pub fn debounce(now_ms: u64, last_ms: u64) -> Debounce {
    if now_ms.saturating_sub(last_ms) < PLAY_PAUSE_DEBOUNCE_MS {
        Debounce::Hold
    } else {
        Debounce::Apply
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rapid_commands_are_held() {
        assert_eq!(debounce(1000, 950), Debounce::Hold);
        assert_eq!(debounce(1000, 900), Debounce::Apply);
        assert_eq!(debounce(0, 0), Debounce::Hold);
    }

    #[test]
    fn bus_volume_reads_back_as_the_setting() {
        use crate::app::audio_settings::percentage_to_db;
        for percent in [100.0, 50.0, 10.0, 1.0] {
            let gain = db_to_gain(percentage_to_db(percent));
            assert!(
                (gain - percent / 100.0).abs() < 1e-4,
                "{percent}% -> {gain}"
            );
        }
        assert_eq!(db_to_gain(percentage_to_db(0.0)), 0.0);
    }
}
