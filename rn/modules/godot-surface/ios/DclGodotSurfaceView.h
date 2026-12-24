// The engine's view as a React Native view: React owns its frame, clipping and stacking, so the
// preview no longer needs a rectangle reported to the core to fake the composition.
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// Borrowed and returned through `DclGodotHost`; the names are matched at runtime so this pod does
/// not depend on the app target's headers.
extern NSString *const DclGodotHostClassName;
extern NSString *const DclGodotBorrowSelector;
extern NSString *const DclGodotReturnSelector;

NS_ASSUME_NONNULL_END
