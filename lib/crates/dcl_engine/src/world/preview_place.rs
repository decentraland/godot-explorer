//! Where the shell's hole puts the avatar preview, and whether the render target has to follow.

use godot::builtin::{Rect2, Vector2};

pub struct Placement {
    pub position: Vector2,
    /// `None` when the preview is already the size asked for. Resizing a `SubViewport` reallocates
    /// its render target, so an unchanged rect must not go through it.
    pub size: Option<Vector2>,
}

/// The shell reports device pixels; Godot positions controls in its scaled viewport units.
pub fn placement(current_size: Vector2, rect: Rect2, scale: f32) -> Placement {
    let size = rect.size * scale;
    Placement {
        position: rect.position * scale,
        size: (size != current_size).then_some(size),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect2 {
        Rect2::new(Vector2::new(x, y), Vector2::new(w, h))
    }

    #[test]
    fn a_move_does_not_resize_the_render_target() {
        let current = Vector2::new(1170.0, 900.0);
        let placed = placement(current, rect(0.0, 300.0, 1170.0, 900.0), 1.0);
        assert_eq!(placed.position, Vector2::new(0.0, 300.0));
        assert_eq!(placed.size, None);
    }

    #[test]
    fn the_same_hole_stays_centered_after_the_surface_takes_over_the_window() {
        let hole = rect(0.0, 0.0, 1080.0, 1901.0);
        let initial = placement(Vector2::ZERO, hole, 1600.0 / 2340.0);
        let scale = 1600.0 / 1901.0;
        let settled = placement(initial.size.unwrap(), hole, scale);
        let size = settled.size.unwrap();
        assert!((size.x / scale * 0.5 - 540.0).abs() < 0.01);
        assert_eq!(placement(size, hole, scale).size, None);
    }

    #[test]
    fn a_new_size_asks_for_the_render_target() {
        let current = Vector2::new(1170.0, 900.0);
        let placed = placement(current, rect(0.0, 300.0, 1170.0, 1400.0), 1.0);
        assert_eq!(placed.size, Some(Vector2::new(1170.0, 1400.0)));
    }

    #[test]
    fn the_scale_applies_to_both_the_position_and_the_size() {
        let placed = placement(Vector2::ZERO, rect(10.0, 20.0, 100.0, 200.0), 0.5);
        assert_eq!(placed.position, Vector2::new(5.0, 10.0));
        assert_eq!(placed.size, Some(Vector2::new(50.0, 100.0)));
    }
}
