//! `RS_AVATAR` raycasts: sweep the player's capsule instead of a point.

use godot::{
    classes::{CapsuleShape3D, PhysicsDirectSpaceState3D, PhysicsShapeQueryParameters3D},
    prelude::*,
};

/// The capsule of `player.tscn`.
const RADIUS: f32 = 0.3;
const HEIGHT: f32 = 1.6;
/// Taken off the radius so a wall or a floor the player rests on is not an overlap.
const SHRINK: f32 = 0.002;
/// How far around the capsule the contact is looked for once the sweep stopped at it.
const CONTACT_MARGIN: f32 = 0.01;

pub struct AvatarHit {
    pub collider: Option<Gd<Object>>,
    pub rid: Rid,
    pub position: Vector3,
    pub normal: Vector3,
    /// How far the capsule went before it touched.
    pub distance: f32,
}

/// The capsule query of one scene, reused by its casts.
pub struct AvatarCast {
    query: Gd<PhysicsShapeQueryParameters3D>,
}

impl Default for AvatarCast {
    fn default() -> Self {
        let mut shape = CapsuleShape3D::new_gd();
        shape.set_radius(RADIUS - SHRINK);
        shape.set_height(HEIGHT - 2.0 * SHRINK);
        let mut query = PhysicsShapeQueryParameters3D::new_gd();
        query.set_shape(&shape);
        query.set_collide_with_areas(false);
        Self { query }
    }
}

impl AvatarCast {
    /// The first thing a capsule with its feet at `feet` meets along `motion`.
    pub fn nearest(
        &mut self,
        space: &mut Gd<PhysicsDirectSpaceState3D>,
        feet: Vector3,
        motion: Vector3,
        collision_mask: u32,
        exclude: &Array<Rid>,
    ) -> Option<AvatarHit> {
        let center = feet + Vector3::UP * (HEIGHT * 0.5);
        let query = &mut self.query;
        query.set_collision_mask(collision_mask);
        query.set_exclude(exclude);
        query.set_margin(0.0);
        query.set_motion(motion);
        query.set_transform(Transform3D::new(Basis::IDENTITY, center));

        // [share of the motion that is free, share at which it touches]; 1 and 1 without a hit
        let shares = space.cast_motion(&*query);
        let (free, touching) = (shares.get(0)?, shares.get(1)?);
        if free >= 1.0 {
            return None;
        }

        query.set_margin(CONTACT_MARGIN);
        query.set_motion(Vector3::ZERO);
        query.set_transform(Transform3D::new(
            Basis::IDENTITY,
            center + motion * touching,
        ));
        let contact = space.get_rest_info(&*query);
        let collider_id = contact.get("collider_id")?.try_to::<i64>().ok()?;
        Some(AvatarHit {
            collider: Gd::try_from_instance_id(InstanceId::try_from_i64(collider_id)?).ok(),
            rid: contact.get("rid")?.try_to::<Rid>().ok()?,
            position: contact.get("point")?.try_to::<Vector3>().ok()?,
            normal: contact.get("normal")?.try_to::<Vector3>().ok()?,
            distance: motion.length() * free,
        })
    }
}
