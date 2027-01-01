use super::*;
#[cfg(feature = "use_pulse")]
use crate::analytics::data_definition::SegmentEventPulseDisconnected;

impl CommunicationManager {
    /// The connection monitor saw the network come back: Pulse and a dropped scene room stop
    /// waiting out their backoff.
    pub(super) fn retry_rooms_now(&mut self) {
        #[cfg(feature = "use_pulse")]
        if let Some(room) = self.pulse_room.as_mut() {
            room.retry_now(Instant::now());
        }
        #[cfg(feature = "use_livekit")]
        if self.scene_room_reconnect_at.is_some() {
            self.scene_room_reconnect_backoff_secs = SCENE_ROOM_RECONNECT_BASE_SECS;
            self.scene_room_reconnect_at = Some(Instant::now());
        }
    }

    pub(super) fn stop_comms(&mut self, reason: i32) {
        if self.block_auto_reconnect {
            return;
        }
        self.block_auto_reconnect = true;
        self.recovery.stopped = Some(reason);
        let connection = self.current_connection_str.clone();
        self.clean();
        self.current_connection_str = connection;
        self.saved_adapter_for_resume = GString::default();
        self.base_mut()
            .emit_signal("disconnected", &[reason.to_variant()]);
    }

    pub(super) fn sync_island_with_pulse(&mut self) {
        #[cfg(feature = "use_livekit")]
        {
            #[cfg(feature = "use_pulse")]
            let ready = !self.block_auto_reconnect
                && self
                    .pulse_room
                    .as_ref()
                    .is_some_and(PulseRoom::is_established);
            #[cfg(not(feature = "use_pulse"))]
            let ready = false;
            if let CommsConnection::Archipelago(archipelago) = &mut self.current_connection {
                archipelago.set_pulse_ready(ready);
            }
        }
    }

    #[cfg(feature = "use_pulse")]
    pub(super) fn poll_pulse_room(&mut self) {
        if self.block_auto_reconnect || self.comms_on_hold {
            return;
        }
        let now = Instant::now();
        let Some(room) = self.pulse_room.as_mut() else {
            return;
        };
        let events = room.poll(now, || {
            let identity = DclGlobal::singleton().bind().get_player_identity();
            let identity = identity.bind();
            Some((
                identity.try_get_ephemeral_auth_chain()?,
                identity
                    .clone_profile()
                    .map(|p| p.version as i32)
                    .unwrap_or(0),
            ))
        });

        // A terminal reason outranks the failed-attempt event from the same poll.
        if let Some(reason) = events.iter().find_map(|event| match event {
            PulseRoomEvent::Dead { reason } => Some(*reason),
            _ => None,
        }) {
            if reason == Some(PulseDisconnect::DuplicateSession)
                && self.recovery.reclaim_after_resume(now)
            {
                if let Some(mut room) = self.pulse_room.take() {
                    room.clean();
                }
                self.sync_island_with_pulse();
                self.ensure_pulse_room();
                return;
            }
            self.report_pulse_disconnected("terminal");
            match reason {
                Some(PulseDisconnect::DuplicateSession) => self.stop_comms(0),
                Some(PulseDisconnect::Banned) => self.stop_comms(5),
                _ => self.stop_comms(4),
            }
            return;
        }
        for event in events {
            match event {
                PulseRoomEvent::Established => {
                    self.pulse_teleport_pending = true;
                    if self.recovery.established() {
                        self.base_mut().emit_signal("pulse_recovered", &[]);
                    }
                }
                PulseRoomEvent::AttemptFailed => {
                    self.recovery.failures = self.recovery.failures.saturating_add(1);
                }
                PulseRoomEvent::Dead { .. } => unreachable!(),
            }
        }
        if self
            .pulse_room
            .as_ref()
            .is_some_and(|room| !room.is_established())
            && self.recovery.unavailable(now)
        {
            self.report_pulse_disconnected("outage");
            self.base_mut()
                .emit_signal("disconnected", &[4i32.to_variant()]);
        }
        if self.pulse_teleport_pending {
            self.try_send_pulse_teleport();
        }
    }

    #[cfg(feature = "use_pulse")]
    fn report_pulse_disconnected(&self, trigger: &str) {
        let Some(room) = self.pulse_room.as_ref() else {
            return;
        };
        let failure = room.last_failure();
        let event = SegmentEventPulseDisconnected {
            trigger: trigger.to_owned(),
            reason: failure.reason.map(|reason| format!("{reason:?}")),
            failed_step: failure.step.map(str::to_owned),
            error: failure
                .error
                .as_ref()
                .map(|error| error.chars().take(200).collect()),
            failed_attempts: self.recovery.failures,
            pulse_state: room.state_name().to_owned(),
            // Filled by Metrics, which owns the platform plugins.
            network_type: None,
        };
        let mut metrics = DclGlobal::singleton().bind().metrics.clone();
        let mut metrics = metrics.bind_mut();
        metrics.track_pulse_disconnected(event);
        // Players often close the app at this modal, before the periodic flush.
        metrics.flush();
    }

    pub(super) fn retry_pulse_connection(&mut self) {
        // Eviction and platform bans require leaving the stopped session.
        if matches!(self.recovery.stopped, Some(0 | 5)) {
            return;
        }
        self.block_auto_reconnect = false;
        self.recovery.stopped = None;
        self.recovery.reset_outage();
        #[cfg(feature = "use_pulse")]
        {
            if let Some(mut room) = self.pulse_room.take() {
                room.clean();
            }
            self.sync_island_with_pulse();
            self.ensure_pulse_room();
        }
        let connection = self.current_connection_str.clone();
        if !connection.is_empty() && matches!(self.current_connection, CommsConnection::None) {
            self.change_adapter(connection);
        }
        #[cfg(feature = "use_livekit")]
        {
            let scene_id = DclGlobal::singleton()
                .bind()
                .get_scene_runner()
                .bind()
                .get_current_parcel_scene_id();
            self._on_change_scene_id(scene_id);
        }
    }
}
