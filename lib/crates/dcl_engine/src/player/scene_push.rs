//! Scene pushes on the local player that body.rs's legacy rules (Unity's) don't cover: the fixed
//! tick a legacy vertical force steps on, and the physical pushes of `physics_vector`
//! (dcl-one#4496).

/// Unity steps the character at 50 Hz. A legacy vertical force between g and 4g makes the vertical
/// speed step up and back around 0, and the drift that leaves depends on that step (30 N climbs
/// about 0.2 m/s, 11 N sinks about 0.29 m/s), so it is stepped at Unity's rate at any frame rate.
pub(super) const LEGACY_FORCE_TICK: f32 = 0.02;

/// Within this height above the ground an upward legacy impulse gives the jumps back (Unity
/// `ApplyExternalImpulse.JUMP_RESET_GROUND_DISTANCE`).
pub(super) const LEGACY_JUMP_RESET_DISTANCE: f32 = 1.0;

/// While the speed a physics push gives rises, it fades with this time constant, the rate the
/// horizontal pushes fade at (1 / `EXT_ENV_DRAG`). A fall does not fade.
const PHYSICS_RISE_FADE_TIME: f32 = 1.0 / 1.5;
/// The vertical speed a push holds the player within: past it a force over 4g would build speed
/// the player never moves at.
const MAX_PUSH_SPEED: f32 = 50.0;

#[derive(Default)]
pub(super) struct LegacyForceClock {
    since_tick: f32,
}

impl LegacyForceClock {
    /// The vertical speed `vy` after `dt` under gravity less a legacy vertical force `force_y`.
    /// Gravity is `rise_gravity` while the speed rises, `fall_gravity` otherwise. With a force the
    /// speed steps every `LEGACY_FORCE_TICK` and holds in between; without one it steps over `dt`.
    pub fn step(
        &mut self,
        mut vy: f32,
        force_y: f32,
        fall_gravity: f32,
        rise_gravity: f32,
        dt: f32,
    ) -> f32 {
        let gravity = |vy: f32| if vy > 0.0 { rise_gravity } else { fall_gravity };
        if force_y == 0.0 {
            self.since_tick = 0.0;
            return vy - gravity(vy) * dt;
        }
        self.since_tick += dt;
        while self.since_tick >= LEGACY_FORCE_TICK {
            self.since_tick -= LEGACY_FORCE_TICK;
            vy -= (gravity(vy) - force_y) * LEGACY_FORCE_TICK;
        }
        vy.clamp(-MAX_PUSH_SPEED, MAX_PUSH_SPEED)
    }

    /// The force lifted the player off the ground on this frame: Unity's grounded tick.
    pub fn restart(&mut self) {
        self.since_tick = 0.0;
    }
}

/// The vertical speed physics pushes add to the player's own. With the player's own speed it makes
/// one ballistic speed under plain gravity (no 4× while rising, no fall cancel), which fades with
/// `PHYSICS_RISE_FADE_TIME` while it rises. Horizontally physics pushes join the legacy push
/// velocity, whose rules are the same.
#[derive(Default)]
pub(super) struct PhysicsPush {
    pub vy: f32,
    /// A push lifted the player off the ground and it still rises: it is not on the ground.
    pub launched: bool,
}

impl PhysicsPush {
    /// One tick, before the player's own vertical move: takes the tick's physics impulse and force
    /// (vertical parts). `grounded`: the player stands on the ground; `own_vy`: its own vertical
    /// speed, which gravity drives in the air; `glide_sink`: the glider's sink speed while gliding.
    /// Returns whether the push holds the player off the ground this tick. Without a push it does
    /// nothing.
    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        impulse_y: f32,
        force_y: f32,
        grounded: bool,
        own_vy: &mut f32,
        glide_sink: Option<f32>,
        gravity: f32,
        dt: f32,
    ) -> bool {
        if self.vy == 0.0 && impulse_y == 0.0 && force_y == 0.0 && !self.launched {
            return false;
        }
        self.vy += impulse_y;
        if grounded && !self.launched {
            // The ground stops what is left of a landing's fall and holds the player until the
            // push beats this tick's gravity, which body.rs then applies to the player's own speed.
            let lift = self.vy + own_vy.min(0.0) + force_y * dt;
            *own_vy = own_vy.max(0.0);
            self.launched = lift > gravity * dt;
            self.vy = if self.launched { lift } else { 0.0 };
        } else if let Some(sink) = glide_sink.filter(|sink| *sink > 0.0) {
            // The glider fades the push toward what the force holds against it, with the time
            // constant at which gravity settles at the sink speed.
            let tau = sink / gravity;
            let target = force_y * tau;
            self.vy = target + (self.vy - target) * (-dt / tau).exp();
        } else {
            // body.rs applies gravity to the player's own speed; the push takes in what that
            // pulled down each tick, so the two never run apart against the clamp. The push
            // fades while it rises; a jump's own rise keeps its own slowdown.
            self.vy += own_vy.min(0.0);
            *own_vy = own_vy.max(0.0);
            self.vy += (force_y - self.vy.max(0.0) / PHYSICS_RISE_FADE_TIME) * dt;
        }
        self.vy = self.vy.clamp(-MAX_PUSH_SPEED, MAX_PUSH_SPEED);
        if self.vy + *own_vy <= 0.0 {
            self.launched = false;
            // Without a force the push is spent once the player falls: the fall goes back to its
            // own speed and body.rs's rules.
            if force_y == 0.0 {
                *own_vy += self.vy;
                self.vy = 0.0;
            }
        }
        self.launched
    }

    /// The player hit a ceiling: the push stops rising.
    pub fn stop_rise(&mut self) {
        if self.vy > 0.0 {
            self.vy = 0.0;
            self.launched = false;
        }
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const G: f32 = 10.0;

    /// Mean vertical speed over `seconds` of a legacy force on a player that hovers in the air,
    /// stepped at `hz`, with body.rs's gravity: 4g while rising.
    fn legacy_hover_drift(force_y: f32, hz: f32, seconds: f32) -> f32 {
        let dt = 1.0 / hz;
        let mut clock = LegacyForceClock::default();
        let (mut vy, mut y) = (0.0, 0.0);
        let frames = (seconds * hz).round() as usize;
        for _ in 0..frames {
            vy = clock.step(vy, force_y, G, 4.0 * G, dt);
            y += vy * dt;
        }
        y / seconds
    }

    #[test]
    fn a_legacy_force_drifts_as_in_unity_at_any_frame_rate() {
        // Unity's 50 Hz drift: 30 N climbs 0.2 m/s, 11 N sinks 0.29 m/s.
        for hz in [30.0, 60.0, 144.0] {
            let climb = legacy_hover_drift(30.0, hz, 20.0);
            let sink = legacy_hover_drift(11.0, hz, 20.0);
            assert!((climb - 0.2).abs() < 0.02, "30 N at {hz} Hz: {climb} m/s");
            assert!((sink + 0.29).abs() < 0.03, "11 N at {hz} Hz: {sink} m/s");
        }
    }

    #[test]
    fn a_legacy_force_over_4g_holds_the_speed_within_the_bound() {
        let mut clock = LegacyForceClock::default();
        let mut vy = 0.0;
        for _ in 0..600 {
            vy = clock.step(vy, 100.0, G, 4.0 * G, 1.0 / 60.0);
        }
        assert_eq!(vy, MAX_PUSH_SPEED);
    }

    #[test]
    fn without_a_force_gravity_steps_every_frame() {
        let mut clock = LegacyForceClock::default();
        let vy = clock.step(0.0, 0.0, G, 4.0 * G, 1.0 / 60.0);
        assert!((vy + G / 60.0).abs() < 1e-6);
    }

    /// Peak height of a player standing on the ground when a physics impulse `impulse_y` arrives,
    /// with body.rs's own vertical speed: gravity g while it falls.
    fn physics_impulse_peak(impulse_y: f32, hz: f32) -> f32 {
        let dt = 1.0 / hz;
        let mut push = PhysicsPush::default();
        let (mut own, mut y, mut peak) = (0.0_f32, 0.0_f32, 0.0_f32);
        let mut grounded = true;
        for frame in 0..(10.0 * hz) as usize {
            let impulse = if frame == 0 { impulse_y } else { 0.0 };
            let launched = push.step(impulse, 0.0, grounded, &mut own, None, G, dt);
            grounded = grounded && !launched;
            if !grounded {
                own -= G * dt;
            }
            y += (own + push.vy) * dt;
            peak = peak.max(y);
            if y <= 0.0 && frame > 0 {
                break;
            }
        }
        peak
    }

    /// The closed form of dv/dt = -g - v / τ while rising, from `v0`.
    fn closed_form_peak(v0: f32) -> f32 {
        let tau = PHYSICS_RISE_FADE_TIME;
        tau * v0 - G * tau * tau * (1.0 + v0 / (G * tau)).ln()
    }

    #[test]
    fn a_physics_impulse_peaks_at_the_closed_form_height() {
        for v0 in [5.0, 10.0, 20.0] {
            let expected = closed_form_peak(v0);
            for hz in [30.0, 60.0, 144.0] {
                let peak = physics_impulse_peak(v0, hz);
                assert!(
                    (peak - expected).abs() / expected < 0.05,
                    "{v0} m/s at {hz} Hz: {peak} m, closed form {expected} m"
                );
            }
        }
    }

    /// Vertical speed after `seconds` of a steady physics force from standing.
    fn physics_force_speed(force_y: f32, hz: f32, seconds: f32) -> f32 {
        let dt = 1.0 / hz;
        let mut push = PhysicsPush::default();
        let mut own = 0.0_f32;
        let mut grounded = true;
        for _ in 0..(seconds * hz) as usize {
            let launched = push.step(0.0, force_y, grounded, &mut own, None, G, dt);
            grounded = grounded && !launched;
            if !grounded {
                own -= G * dt;
            }
        }
        own + push.vy
    }

    #[test]
    fn a_physics_force_over_g_settles_at_its_climb_speed() {
        // (F - g) τ
        let speed = physics_force_speed(20.0, 60.0, 10.0);
        assert!(
            (speed - 10.0 * PHYSICS_RISE_FADE_TIME).abs() < 0.2,
            "{speed} m/s"
        );
    }

    #[test]
    fn a_physics_force_up_to_g_leaves_a_standing_player_on_the_ground() {
        for force_y in [5.0, G] {
            assert_eq!(physics_force_speed(force_y, 60.0, 2.0), 0.0);
        }
    }

    #[test]
    fn a_physics_impulse_does_not_stop_a_fall() {
        let mut push = PhysicsPush::default();
        let mut own = -8.0;
        push.step(3.0, 0.0, false, &mut own, None, G, 1.0 / 60.0);
        assert!(push.vy + own < 0.0, "the player still falls");
    }

    #[test]
    fn the_glider_takes_a_physics_push_back_to_its_sink_speed() {
        // τ = sink / g = 0.1 s: half a second is five of them.
        let mut push = PhysicsPush {
            vy: 10.0,
            launched: true,
        };
        let mut own = -1.0_f32;
        for _ in 0..30 {
            push.step(0.0, 0.0, false, &mut own, Some(1.0), G, 1.0 / 60.0);
            // body.rs: gravity, held at the glider's sink speed.
            own = (own - G / 60.0).max(-1.0);
        }
        assert_eq!(push.vy, 0.0, "the push is spent");
        assert!((own + 1.0).abs() < 1e-3, "{own} m/s");
    }
}
