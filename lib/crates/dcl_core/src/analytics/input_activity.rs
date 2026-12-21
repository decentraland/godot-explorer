//! Which kinds of input the player used since the last performance report, and how long ago the
//! latest one was. Only the kind is kept: never which key was pressed or where a finger was.

use super::data_definition::SegmentEventPerformanceMetrics;

#[derive(Clone, Copy)]
pub enum InputKind {
    Touch,
    Joystick,
    Keyboard,
    Camera,
}

#[derive(Default)]
pub struct InputActivity {
    last_input_ms: Option<u64>,
    touch: bool,
    joystick: bool,
    keyboard: bool,
    camera: bool,
}

impl InputActivity {
    pub fn mark(&mut self, kind: InputKind, now_ms: u64) {
        self.last_input_ms = Some(now_ms);
        match kind {
            InputKind::Touch => self.touch = true,
            InputKind::Joystick => self.joystick = true,
            InputKind::Keyboard => self.keyboard = true,
            InputKind::Camera => self.camera = true,
        }
    }

    /// Writes the activity since the previous report and starts a new window. The time of the
    /// latest input carries over, so it keeps growing while the player is idle.
    pub fn report(&mut self, now_ms: u64, metrics: &mut SegmentEventPerformanceMetrics) {
        metrics.seconds_since_last_input = self
            .last_input_ms
            .map(|last| now_ms.saturating_sub(last) as f32 / 1000.0);
        metrics.input_touch = self.touch;
        metrics.input_joystick = self.joystick;
        metrics.input_keyboard = self.keyboard;
        metrics.input_camera = self.camera;

        *self = Self {
            last_input_ms: self.last_input_ms,
            ..Default::default()
        };
    }
}

#[cfg(test)]
mod tests {
    use super::super::{data_definition::SegmentEvent, frame::Frame};
    use super::*;

    fn report(activity: &mut InputActivity, now_ms: u64) -> SegmentEventPerformanceMetrics {
        let mut frame = Frame::new();
        let event = (0..1000).find_map(|_| frame.process(16.0));
        let Some(SegmentEvent::PerformanceMetrics(mut metrics)) = event else {
            panic!("1000 frames make a performance report");
        };
        activity.report(now_ms, &mut metrics);
        *metrics
    }

    fn used(metrics: &SegmentEventPerformanceMetrics) -> [bool; 4] {
        [
            metrics.input_touch,
            metrics.input_joystick,
            metrics.input_keyboard,
            metrics.input_camera,
        ]
    }

    #[test]
    fn no_input_yet_reports_no_time() {
        let metrics = report(&mut InputActivity::default(), 30_000);
        assert_eq!(metrics.seconds_since_last_input, None);
        assert_eq!(used(&metrics), [false; 4]);

        let json = serde_json::to_value(&metrics).unwrap();
        assert!(json.get("seconds_since_last_input").is_none());
        assert_eq!(json["input_joystick"], false);
    }

    #[test]
    fn each_kind_sets_its_own_flag() {
        for (index, kind) in [
            InputKind::Touch,
            InputKind::Joystick,
            InputKind::Keyboard,
            InputKind::Camera,
        ]
        .into_iter()
        .enumerate()
        {
            let mut activity = InputActivity::default();
            activity.mark(kind, 1_000);
            let metrics = report(&mut activity, 3_500);
            assert_eq!(metrics.seconds_since_last_input, Some(2.5));
            let mut expected = [false; 4];
            expected[index] = true;
            assert_eq!(used(&metrics), expected);
        }
    }

    #[test]
    fn the_time_keeps_growing_while_idle_and_the_flags_clear() {
        let mut activity = InputActivity::default();
        activity.mark(InputKind::Joystick, 10_000);
        report(&mut activity, 15_000);

        let metrics = report(&mut activity, 40_000);
        assert_eq!(metrics.seconds_since_last_input, Some(30.0));
        assert_eq!(used(&metrics), [false; 4]);
    }
}
