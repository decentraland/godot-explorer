#ifndef WEB_KIT_H
#define WEB_KIT_H

#include "core/object/class_db.h"
#include "core/version.h"
#include "core/io/image.h"
#include "core/variant/typed_array.h"

#ifdef __OBJC__
@class ASWebAuthenticationSession;
@class WebKitAuthenticationDelegate;
@class SafariAuthDelegate;
@class SFSafariViewController;
@class CalendarEventDelegate;
@class UNUserNotificationCenter;
@class NotificationDatabase;
@class AVPlayerWrapper;
#else
typedef void ASWebAuthenticationSession;
typedef void WebKitAuthenticationDelegate;
typedef void SafariAuthDelegate;
typedef void SFSafariViewController;
typedef void CalendarEventDelegate;
typedef void UNUserNotificationCenter;
typedef void NotificationDatabase;
typedef void AVPlayerWrapper;
#endif

#include <map>

class DclGodotiOS : public Object {
    GDCLASS(DclGodotiOS, Object);

    static DclGodotiOS *instance;
    static void _bind_methods();

    ASWebAuthenticationSession *authSession;
    WebKitAuthenticationDelegate *authDelegate;
    SafariAuthDelegate *safariAuthDelegate;
    CalendarEventDelegate *calendarDelegate;
    NotificationDatabase *notificationDatabase;

    // AVPlayer management
    std::map<int, AVPlayerWrapper*> avPlayers;
    int nextAvPlayerId;

public:
	static String receivedUrl;
    // APNs device token as lowercase hex; "" until it resolves or when registration failed.
    static String apnsToken;

    void print_version();
    String test_logging();
    void open_auth_url(String url);
    void open_safari_auth_url(String url);
    void open_webview_url(String url);
    String get_deeplink_url();
    Dictionary get_mobile_device_info();
    Dictionary get_mobile_metrics();
    String get_network_type();
    bool add_calendar_event(String title, String description, int64_t start_time, int64_t end_time, String location);
    bool share_text(String text);
    bool share_text_with_image(String text, Ref<Image> image);

    // Photo gallery picker — presents PHPickerViewController and delivers the
    // chosen image as JPEG bytes via the image_picked signal. `jpeg_quality`
    // is 1..100 (GDScript-friendly); it is mapped to 0..1 for UIKit.
    void pick_image_from_gallery(int max_dimension, int jpeg_quality);

    // Local notifications - Phase 1 API
    void request_notification_permission();
    bool has_notification_permission();

    // Remote push (APNs). push_service.mm requests the token on every launch; it lands
    // asynchronously, so connect to apns_token_ready and then read the cached value.
    String get_apns_token();

    // Tenjin MMP (tenjin_service.mm). No-ops until the SDK is in the build; same contract as
    // the Android plugin. tenjin_get_attribution() returns {status: pending|ok|error, ...}.
    bool tenjin_start(String sdk_key, String user_id);
    bool tenjin_event(String name, int value);
    Dictionary tenjin_get_attribution();
    String tenjin_get_analytics_installation_id();
    bool skan_update_conversion_value(int fine, String coarse);

    // App Tracking Transparency (tracking_service.mm). The ids are "" when unavailable: the
    // IDFA needs an `authorized` status. The prompt's answer lands on tracking_authorization_result.
    String get_tracking_authorization_status();
    void request_tracking_authorization();
    String get_advertising_id();
    String get_vendor_id();
    bool schedule_local_notification(String notification_id, String title, String body, int delay_seconds);
    bool cancel_local_notification(String notification_id);
    bool cancel_all_local_notifications();
    void clear_badge_number();

    // Database API - Phase 3 unified queue management
    bool db_insert_notification(String id, String title, String body, int64_t trigger_timestamp, int is_scheduled, String data, String image_base64);
    bool db_update_notification(String id, Dictionary updates);
    bool db_delete_notification(String id);
    TypedArray<Dictionary> db_query_notifications(String where_clause, String order_by, int limit);
    int db_count_notifications(String where_clause);
    int db_clear_expired(int64_t current_timestamp);
    bool db_mark_scheduled(String id, bool is_scheduled);
    Dictionary db_get_notification(String id);
    int db_clear_all();
    String db_get_notification_image_blob(String id);

    // OS Notification API - Phase 3 renamed for clarity
    bool os_schedule_notification(String notification_id, String title, String body, int delay_seconds);
    bool os_cancel_notification(String notification_id);
    PackedStringArray os_get_scheduled_ids();

    // AVPlayer API - Hardware-accelerated video playback with zero-copy GPU textures
    int createAVPlayer();
    void avPlayerRelease(int player_id);
    int avPlayerInitSurface(int player_id, int width, int height);
    bool avPlayerSetSourceUrl(int player_id, String url);
    bool avPlayerSetSourceLocal(int player_id, String file_path);
    void avPlayerPlay(int player_id);
    void avPlayerPause(int player_id);
    void avPlayerStop(int player_id);
    void avPlayerSetPosition(int player_id, float position_sec);
    float avPlayerGetPosition(int player_id);
    float avPlayerGetDuration(int player_id);
    bool avPlayerIsPlaying(int player_id);
    int avPlayerGetVideoWidth(int player_id);
    int avPlayerGetVideoHeight(int player_id);
    bool avPlayerHasVideoSizeChanged(int player_id);
    int avPlayerGetTextureWidth(int player_id);
    int avPlayerGetTextureHeight(int player_id);
    void avPlayerSetVolume(int player_id, float volume);
    float avPlayerGetVolume(int player_id);
    void avPlayerSetLooping(int player_id, bool loop);
    void avPlayerSetPlaybackRate(int player_id, float rate);
    bool avPlayerHasNewPixelBuffer(int player_id);
    uint64_t avPlayerAcquireIOSurfacePtr(int player_id);
    String avPlayerGetInfo(int player_id);

    // App Attest — proves to the server that requests come from a genuine,
    // un-tampered build of the app on this device. Three async methods +
    // three completion signals. clientDataHash is computed in GDScript so
    // the SHA256 chain stays visible alongside the request body.
    bool attestation_is_supported();
    void attestation_generate_key();
    void attestation_attest_key(String key_id, PackedByteArray client_data_hash);
    void attestation_generate_assertion(String key_id, PackedByteArray client_data_hash);

    // Device anchor — UUID persisted in Keychain. Survives uninstall on
    // the same device because Keychain items outlive the app sandbox.
    // Used as the silent-guest-login anchor.
    String get_device_anchor_id();

    // Called from Objective-C when a deeplink is received
    static void emit_deeplink_received(String url);

    // Called from the injected APNs delegate callbacks (main thread). Empty on failure.
    static void emit_apns_token_ready(String token);
    // Called from the requestAuthorization completion, marshalled to the main thread.
    static void emit_notification_permission_result(bool granted);
    static void emit_tracking_authorization_result(String status);

    // Called from DCAppAttestService completion handlers (always marshalled
    // to the main thread first). `key_id` is Apple's base64-encoded keyId.
    static void emit_attestation_key_generated(String key_id, String error);
    static void emit_attestation_attest_completed(String attestation_object_b64u, String error);
    static void emit_attestation_assertion_completed(String assertion_b64u, String error);

    static DclGodotiOS *get_singleton();

    DclGodotiOS();
    ~DclGodotiOS();
};

#endif // WEB_KIT_H
