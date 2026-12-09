//! `PBAudioStream` and `PBVideoPlayer` share the same three positioning fields,
//! and both play through backends that mix outside Godot's audio graph:
//! ExoPlayer on Android, AVPlayer on iOS, and nothing on desktop. A Godot
//! `AudioStreamPlayer3D` never sees those samples, so it cannot pan or attenuate
//! them (issue #2800). What those backends do accept is a scalar volume, so the
//! rolloff is folded into the volume we push to them, next to the master and
//! scene levels they already miss from the buses.
//!
//! Panning is still missing: it needs the decoded PCM inside a Godot
//! `AudioStreamPlayer3D`, which is the decode path neither component has.

/// `spatial_max_distance` default, from the protocol definition.
pub const DEFAULT_MAX_DISTANCE: f32 = 60.0;

/// The `spatial*` fields of a media component, resolved into what a backend can
/// actually apply.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MediaSpatialAudio {
    pub spatial: bool,
    pub min_distance: f32,
    pub max_distance: f32,
}

impl Default for MediaSpatialAudio {
    fn default() -> Self {
        Self::resolve(None, None, None, false)
    }
}

impl MediaSpatialAudio {
    /// `spatial: true` alone does not position anything: the reference client
    /// requires a transform on the entity too, so an entity without one keeps
    /// playing flat.
    pub fn resolve(
        spatial: Option<bool>,
        min_distance: Option<f32>,
        max_distance: Option<f32>,
        has_transform: bool,
    ) -> Self {
        let max_distance = max_distance.unwrap_or(DEFAULT_MAX_DISTANCE).max(0.0);
        Self {
            spatial: spatial.unwrap_or(false) && has_transform,
            min_distance: min_distance.unwrap_or(0.0).clamp(0.0, max_distance),
            max_distance,
        }
    }

    /// Unity's `AudioRolloffMode.Linear`, which the reference client forces for
    /// media: full volume up to `min_distance`, then linear to silence at
    /// `max_distance`.
    pub fn gain_at(&self, distance: f32) -> f32 {
        if !self.spatial || distance <= self.min_distance {
            return 1.0;
        }
        if distance >= self.max_distance {
            return 0.0;
        }
        // Strictly between the two, so the span is positive.
        let span = self.max_distance - self.min_distance;
        ((self.max_distance - distance) / span).clamp(0.0, 1.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absent_spatial_plays_flat() {
        let resolved = MediaSpatialAudio::resolve(None, None, None, true);
        assert!(!resolved.spatial);
        assert_eq!(resolved.gain_at(0.0), 1.0);
        assert_eq!(resolved.gain_at(500.0), 1.0);
    }

    #[test]
    fn spatial_without_transform_plays_flat() {
        let resolved = MediaSpatialAudio::resolve(Some(true), None, None, false);
        assert!(!resolved.spatial);
        assert_eq!(resolved.gain_at(500.0), 1.0);
    }

    #[test]
    fn defaults_match_the_protocol() {
        let resolved = MediaSpatialAudio::resolve(Some(true), None, None, true);
        assert_eq!(resolved.min_distance, 0.0);
        assert_eq!(resolved.max_distance, DEFAULT_MAX_DISTANCE);
        assert_eq!(resolved.max_distance, 60.0);
    }

    #[test]
    fn gain_ramps_linearly_from_min_to_max() {
        let resolved = MediaSpatialAudio::resolve(Some(true), Some(10.0), Some(60.0), true);
        assert_eq!(resolved.gain_at(0.0), 1.0);
        assert_eq!(resolved.gain_at(10.0), 1.0);
        assert_eq!(resolved.gain_at(35.0), 0.5);
        assert_eq!(resolved.gain_at(60.0), 0.0);
        assert_eq!(resolved.gain_at(90.0), 0.0);
    }

    #[test]
    fn gain_is_linear_from_zero_when_min_distance_is_absent() {
        let resolved = MediaSpatialAudio::resolve(Some(true), None, Some(60.0), true);
        assert_eq!(resolved.gain_at(0.0), 1.0);
        assert_eq!(resolved.gain_at(30.0), 0.5);
        assert_eq!(resolved.gain_at(60.0), 0.0);
    }

    #[test]
    fn negative_max_distance_silences_the_source() {
        let resolved = MediaSpatialAudio::resolve(Some(true), Some(5.0), Some(-10.0), true);
        assert_eq!(resolved.max_distance, 0.0);
        assert_eq!(resolved.min_distance, 0.0);
        assert_eq!(resolved.gain_at(0.0), 1.0);
        assert_eq!(resolved.gain_at(1.0), 0.0);
    }

    #[test]
    fn min_distance_above_max_is_clamped_instead_of_dividing_by_zero() {
        let resolved = MediaSpatialAudio::resolve(Some(true), Some(80.0), Some(60.0), true);
        assert_eq!(resolved.min_distance, 60.0);
        assert_eq!(resolved.gain_at(60.0), 1.0);
        assert_eq!(resolved.gain_at(60.5), 0.0);
    }
}
