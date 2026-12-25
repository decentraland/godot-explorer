use std::collections::{HashMap, HashSet};

use godot::{
    classes::{input::MouseMode, Input},
    prelude::*,
};

use crate::{
    dcl::components::proto_components::sdk::components::common::InputAction,
    godot_classes::dcl_global::DclGlobal,
};

/// Minimum action strength for analog movement actions (joystick) to be
/// considered "pressed" when reporting to the SDK.  This prevents tiny
/// accidental stick displacements from firing spurious IaForward / IaBackward /
/// IaLeft / IaRight events to scenes.
const ANALOG_ACTION_THRESHOLD: f32 = 0.5;

/// The actions that move the player while a scene drives it, read as the native controller reads
/// them: the dead zone is on the length of the stick vector, and nothing is pressed while a panel
/// has the focus. The direction is one of eight, all the actions can tell.
struct PlayerInput {
    focused: bool,
    right: i8,
    forward: i8,
    /// Tilted by less than half of its range: the native controller goes slower there.
    half_tilt: bool,
}

impl PlayerInput {
    fn new(focused: bool, right: f32, forward: f32) -> Self {
        /// Sine of half a sector (22.5 degrees).
        const HALF_SECTOR: f32 = 0.382_683_43;
        let length = right.hypot(forward);
        let moves = focused && length > ANALOG_ACTION_THRESHOLD;
        let axis = |value: f32| match value / length {
            _ if !moves => 0,
            share if share > HALF_SECTOR => 1,
            share if share < -HALF_SECTOR => -1,
            _ => 0,
        };
        Self {
            focused,
            right: axis(right),
            forward: axis(forward),
            half_tilt: moves && length < (1.0 + ANALOG_ACTION_THRESHOLD) * 0.5,
        }
    }

    /// None for the actions that do not move the player. `held` is the state of the action.
    fn is_pressed(&self, action: &InputAction, held: bool) -> Option<bool> {
        match action {
            InputAction::IaRight => Some(self.right > 0),
            InputAction::IaLeft => Some(self.right < 0),
            InputAction::IaForward => Some(self.forward > 0),
            InputAction::IaBackward => Some(self.forward < 0),
            InputAction::IaWalk => Some(self.focused && (held || self.half_tilt)),
            InputAction::IaJump | InputAction::IaModifier => Some(self.focused && held),
            _ => None,
        }
    }
}

/// Strength under which an axis at rest is taken as still.
const STICK_NOISE: f32 = 0.05;

/// The stick that moves the player, read from the four direction actions.
#[derive(Default)]
struct MoveStick {
    in_use: bool,
}

impl MoveStick {
    /// Whether a stick, not keys, holds the actions. A key is all or nothing; a stick pushed all
    /// the way along an axis looks like one, so it stays a stick until it is let go.
    fn update(&mut self, strengths: [f32; 4]) -> bool {
        let held = |strength: &f32| *strength > STICK_NOISE;
        self.in_use = strengths.iter().any(held)
            && (self.in_use || strengths.iter().any(|s| held(s) && *s < 1.0));
        self.in_use
    }

    /// x to the right and y forward, up to a length of 1: what the native controller steers with,
    /// dead zone included. None at rest and when keys move the player.
    fn read(&mut self, input: &Gd<Input>) -> Option<Vector2> {
        const ACTIONS: [&str; 4] = ["ia_left", "ia_right", "ia_forward", "ia_backward"];
        if !self.update(ACTIONS.map(|action| input.get_action_raw_strength(action))) {
            return None;
        }
        let [left, right, forward, backward] = ACTIONS;
        let stick = input.get_vector(left, right, forward, backward);
        (stick != Vector2::ZERO).then(|| Vector2::new(stick.x, -stick.y))
    }
}

/// Maps a DCL `InputAction` to the corresponding Godot input action name (`ia_*`).
/// Returns `None` for meta/query actions with no concrete binding (`IaAny`) and for `IaModifier`,
/// which UI cannot be bound to. Shared by the input poller and UI input binding (`DclUiControl`).
pub fn input_action_to_godot_action(action: InputAction) -> Option<&'static str> {
    Some(match action {
        InputAction::IaPointer => "ia_pointer",
        InputAction::IaPrimary => "ia_primary",
        InputAction::IaSecondary => "ia_secondary",
        InputAction::IaForward => "ia_forward",
        InputAction::IaBackward => "ia_backward",
        InputAction::IaRight => "ia_right",
        InputAction::IaLeft => "ia_left",
        InputAction::IaJump => "ia_jump",
        InputAction::IaWalk => "ia_walk",
        InputAction::IaAction3 => "ia_action_3",
        InputAction::IaAction4 => "ia_action_4",
        InputAction::IaAction5 => "ia_action_5",
        InputAction::IaAction6 => "ia_action_6",
        InputAction::IaAny | InputAction::IaModifier => return None,
    })
}

pub struct InputState {
    dcl_to_action: HashMap<InputAction, StringName>,
    pub state: HashMap<InputAction, bool>, // for now, only support bool states
    stick: MoveStick,
    /// The stick in the last frame, for the scene that drives the player: None also when no scene
    /// does, while a panel has the focus and while the walk key is held, which sets the speed.
    pub move_stick: Option<Vector2>,
}

impl InputState {
    pub fn default() -> Self {
        // Derive the action-name map from the single source of truth
        // (`input_action_to_godot_action`) so the two can't drift apart.
        let dcl_to_action: HashMap<InputAction, StringName> = [
            InputAction::IaPointer,
            InputAction::IaPrimary,
            InputAction::IaSecondary,
            InputAction::IaForward,
            InputAction::IaBackward,
            InputAction::IaRight,
            InputAction::IaLeft,
            InputAction::IaJump,
            InputAction::IaWalk,
            InputAction::IaAction3,
            InputAction::IaAction4,
            InputAction::IaAction5,
            InputAction::IaAction6,
        ]
        .into_iter()
        .filter_map(|a| input_action_to_godot_action(a).map(|name| (a, StringName::from(name))))
        .chain([(InputAction::IaModifier, StringName::from("ia_sprint"))])
        .collect();

        let state = HashMap::from_iter(dcl_to_action.keys().map(|k| (*k, false)));

        Self {
            dcl_to_action,
            state,
            stick: MoveStick::default(),
            move_stick: None,
        }
    }

    /// The actions that only steer the avatar, the gait keys among them (Shift is one).
    fn is_movement_action(action: &InputAction) -> bool {
        matches!(
            action,
            InputAction::IaForward
                | InputAction::IaBackward
                | InputAction::IaLeft
                | InputAction::IaRight
                | InputAction::IaWalk
                | InputAction::IaModifier
        )
    }

    /// `driven_player_focused`: None unless a scene drives the player, else whether the world has
    /// the focus.
    pub fn get_new_inputs(
        &mut self,
        driven_player_focused: Option<bool>,
    ) -> HashSet<(InputAction, bool)> {
        let mut result = HashSet::new();
        let input: Gd<Input> = Input::singleton();
        self.move_stick = self
            .stick
            .read(&input)
            .filter(|_| driven_player_focused == Some(true) && !input.is_action_pressed("ia_walk"));
        let player_input = driven_player_focused.map(|focused| {
            let strength = |action| {
                self.dcl_to_action
                    .get(&action)
                    .map_or(0.0, |name| input.get_action_strength(name))
            };
            PlayerInput::new(
                focused,
                strength(InputAction::IaRight) - strength(InputAction::IaLeft),
                strength(InputAction::IaForward) - strength(InputAction::IaBackward),
            )
        });

        // Desktop: Skip the actions when you´re without the pointer locked,
        // it means that you are interacting with the UI.
        // Mobile: Ignore that rule
        let is_pointer_locked = input.get_mouse_mode() == MouseMode::CAPTURED;
        let joypad_window_open = DclGlobal::singleton().bind().joypad_input_active();
        let is_mobile = DclGlobal::singleton().bind().is_mobile;
        let forward_all = is_pointer_locked || is_mobile;
        // The joypad window only opens on on-screen button activity; while it's
        // open, forward action buttons but never WASD/analog movement — typing
        // with an unlocked mouse must not steer the avatar into scenes.
        for (input_action, action_string) in self.dcl_to_action.iter() {
            let player_action = player_input.as_ref().and_then(|player| {
                // A tap can start and end between two polls. The native controller jumps with it.
                let held = input.is_action_pressed(action_string)
                    || input.is_action_just_pressed(action_string);
                player.is_pressed(input_action, held)
            });
            let forward =
                forward_all || (joypad_window_open && !Self::is_movement_action(input_action));
            if !forward && player_action.is_none() {
                continue;
            }
            let current_state = if let Some(pressed) = player_action {
                pressed
            } else if Self::is_movement_action(input_action) {
                // Use strength threshold for movement actions so that tiny
                // analog stick displacements don't send SDK events.
                input.get_action_strength(action_string) > ANALOG_ACTION_THRESHOLD
            } else {
                input.is_action_pressed(action_string)
            };
            if self.state[input_action] != current_state {
                self.state.insert(*input_action, current_state);
                result.insert((*input_action, current_state));
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stick(degrees: f32, length: f32) -> (i8, i8) {
        let (right, forward) = degrees.to_radians().sin_cos();
        let input = PlayerInput::new(true, right * length, forward * length);
        (input.right, input.forward)
    }

    #[test]
    fn keys_and_a_stick_at_rest_are_not_a_stick() {
        let mut stick = MoveStick::default();
        assert!(!stick.update([0.0, 0.0, 0.0, 0.0]));
        assert!(!stick.update([0.0, 1.0, 1.0, 0.0]));
        assert!(!stick.update([0.0, 0.03, 1.0, 0.0]));
    }

    #[test]
    fn a_stick_on_an_axis_is_a_stick_until_it_is_let_go() {
        let mut stick = MoveStick::default();
        assert!(stick.update([0.0, 0.26, 0.97, 0.0]));
        assert!(stick.update([0.0, 0.0, 1.0, 0.0]));
        assert!(!stick.update([0.0, 0.0, 0.0, 0.0]));
        assert!(!stick.update([0.0, 0.0, 1.0, 0.0]));
    }

    #[test]
    fn the_stick_has_eight_equal_directions() {
        assert_eq!(stick(0.0, 1.0), (0, 1));
        assert_eq!(stick(22.0, 1.0), (0, 1));
        assert_eq!(stick(23.0, 1.0), (1, 1));
        assert_eq!(stick(67.0, 1.0), (1, 1));
        assert_eq!(stick(68.0, 1.0), (1, 0));
        assert_eq!(stick(135.0, 1.0), (1, -1));
        assert_eq!(stick(180.0, 1.0), (0, -1));
        assert_eq!(stick(-90.0, 1.0), (-1, 0));
    }

    #[test]
    fn a_half_tilted_diagonal_walks_and_a_touch_does_not_move() {
        assert_eq!(stick(45.0, 0.6), (1, 1));
        assert_eq!(stick(45.0, 0.5), (0, 0));
        assert_eq!(stick(0.0, 0.0), (0, 0));
        let walks =
            |length| PlayerInput::new(true, 0.0, length).is_pressed(&InputAction::IaWalk, false);
        assert_eq!(walks(0.4), Some(false));
        assert_eq!(walks(0.6), Some(true));
        assert_eq!(walks(1.0), Some(false));
    }

    #[test]
    fn a_panel_with_the_focus_releases_the_keys_that_move_the_player() {
        let input = PlayerInput::new(false, 0.0, 1.0);
        for action in [
            InputAction::IaForward,
            InputAction::IaJump,
            InputAction::IaModifier,
            InputAction::IaWalk,
        ] {
            assert_eq!(input.is_pressed(&action, true), Some(false));
        }
        assert_eq!(input.is_pressed(&InputAction::IaPrimary, true), None);
    }
}
