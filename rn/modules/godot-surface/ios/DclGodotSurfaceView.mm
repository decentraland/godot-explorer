#import "DclGodotSurfaceView.h"

#import <React/RCTViewComponentView.h>
#import <react/renderer/components/DclGodotSurface/ComponentDescriptors.h>
#import <react/renderer/components/DclGodotSurface/Props.h>

using namespace facebook::react;

NSString *const DclGodotHostClassName = @"DclGodotHost";
NSString *const DclGodotBorrowSelector = @"borrowEngineViewInto:";
NSString *const DclGodotReturnSelector = @"returnEngineView";

@interface DclGodotSurfaceView : RCTViewComponentView
@end

@implementation DclGodotSurfaceView {
  UIView *_engineView;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<DclGodotSurfaceComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const DclGodotSurfaceProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  _engineView.frame = self.bounds;
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  if (self.window && !_engineView) {
    [self attachEngineView];
  } else if (!self.window && _engineView) {
    [self detachEngineView];
  }
}

// The engine is a process-wide singleton that the app target owns; borrowing is a runtime contract
// so this pod keeps building (and stays inert) in builds without the engine.
- (void)attachEngineView
{
  Class host = NSClassFromString(DclGodotHostClassName);
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-performSelector-leaks"
  if (![host respondsToSelector:NSSelectorFromString(DclGodotBorrowSelector)]) {
    return;
  }
  _engineView = [host performSelector:NSSelectorFromString(DclGodotBorrowSelector) withObject:self];
#pragma clang diagnostic pop
  _engineView.frame = self.bounds;
  _engineView.autoresizingMask = UIViewAutoresizingNone;
}

- (void)detachEngineView
{
  Class host = NSClassFromString(DclGodotHostClassName);
  if ([host respondsToSelector:NSSelectorFromString(DclGodotReturnSelector)]) {
    [host performSelector:NSSelectorFromString(DclGodotReturnSelector)];
  }
  _engineView = nil;
}

@end

Class<RCTComponentViewProtocol> DclGodotSurfaceViewCls(void)
{
  return DclGodotSurfaceView.class;
}
