#import <React/RCTBridgeModule.h>
#import <UserNotifications/UserNotifications.h>

@interface DclNotificationSettings : NSObject <RCTBridgeModule>
@end

@implementation DclNotificationSettings

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_EXPORT_METHOD(hasPermission:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [UNUserNotificationCenter.currentNotificationCenter
      getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        UNAuthorizationStatus status = settings.authorizationStatus;
        resolve(@(status == UNAuthorizationStatusAuthorized ||
                  status == UNAuthorizationStatusProvisional ||
                  status == UNAuthorizationStatusEphemeral));
      }];
}

RCT_EXPORT_METHOD(requestPermission:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [UNUserNotificationCenter.currentNotificationCenter
      requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound |
                                      UNAuthorizationOptionBadge
                    completionHandler:^(BOOL granted, NSError *error) {
                      if (error) {
                        reject(@"permission_failed", error.localizedDescription, error);
                      } else {
                        resolve(@(granted));
                      }
                    }];
}

RCT_EXPORT_METHOD(readPreferences:(NSString *)wallet
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  NSString *key = [@"notification_settings:" stringByAppendingString:wallet];
  resolve([NSUserDefaults.standardUserDefaults stringForKey:key]);
}

RCT_EXPORT_METHOD(savePreferences:(NSString *)wallet
                  json:(NSString *)json
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  NSString *key = [@"notification_settings:" stringByAppendingString:wallet];
  [NSUserDefaults.standardUserDefaults setObject:json forKey:key];
  resolve(nil);
}

@end
