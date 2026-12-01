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
    // The engine view is window sized and shifted underneath; the hole is what clips it.
    self.clipsToBounds = YES;
  }
  return self;
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [self layoutEngineView];
}

// The engine keeps rendering at window size: resizing its view changes the render target and the
// scale it reports, so the surface is a window-sized view shifted so this view's origin shows the
// part of the window it occupies.
- (void)layoutEngineView
{
  if (!_engineView || !self.window) {
    return;
  }
  CGRect origin = [self convertRect:self.bounds toView:nil];
  _engineView.frame = CGRectMake(-origin.origin.x,
                                 -origin.origin.y,
                                 self.window.bounds.size.width,
                                 self.window.bounds.size.height);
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
  _engineView.autoresizingMask = UIViewAutoresizingNone;
  [self layoutEngineView];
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
