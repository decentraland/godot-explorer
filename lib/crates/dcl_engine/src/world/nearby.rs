//! Tells the core who else is in the world whenever that changes: someone came or left, or a
//! profile arrived and gave them a name.

use std::cell::RefCell;

use dcl_core::app::NearbyPlayer;

use crate::fetcher::globals;

#[derive(Default)]
pub struct Nearby {
    reported: RefCell<Vec<NearbyPlayer>>,
}

impl Nearby {
    pub fn report(&self) {
        let blacklist = globals::social_blacklist();
        let blacklist = blacklist.bind();
        let mut players: Vec<NearbyPlayer> = globals::avatars_scene()
            .bind()
            .remote_profiles()
            // Blocked players stay in the scene, hidden: they are nobody's nearby either.
            .filter(|(address, _)| !blacklist.is_blocked_h160(address))
            .map(|(address, profile)| NearbyPlayer {
                address: format!("{address:#x}"),
                name: profile.content.name.clone(),
                has_claimed_name: profile.content.has_claimed_name.unwrap_or(false),
                profile_picture_url: profile
                    .content
                    .avatar
                    .snapshots
                    .as_ref()
                    .and_then(|snapshots| snapshots.face_url.clone())
                    .unwrap_or_default(),
            })
            .collect();
        players.sort_by(|a, b| a.address.cmp(&b.address));
        if *self.reported.borrow() != players {
            globals::engine().bind().report_nearby(players.clone());
            self.reported.replace(players);
        }
    }

    /// The core forgets the players when a world starts or ends; the next report starts from nobody.
    pub fn reset(&self) {
        self.reported.borrow_mut().clear();
    }
}
