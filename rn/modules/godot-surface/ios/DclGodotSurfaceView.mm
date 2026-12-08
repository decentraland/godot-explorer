#import "DclGodotSurfaceView.h"

#import <React/RCTViewComponentView.h>
#import <react/renderer/components/DclGodotSurface/ComponentDescriptors.h>
#import <react/renderer/components/DclGodotSurface/EventEmitters.h>
#import <react/renderer/components/DclGodotSurface/Props.h>

using namespace facebook::react;

NSString *const DclGodotHostClassName = @"DclGodotHost";
NSString *const DclGodotBorrowSelector = @"borrowEngineViewInto:";
NSString *const DclGodotReturnSelector = @"returnEngineView";

@interface DclGodotSurfaceView : RCTViewComponentView <UIGestureRecognizerDelegate>
@end

/// A swipe this long moves the sheet one snap. Shorter than the 50 the touch used to need: past
/// 30 the intent is clear and the drawer answers while the finger is still down.
static const CGFloat kSwipeDistance = 30.0;

@implementation DclGodotSurfaceView {
  UIView *_engineView;
  /// One snap per gesture: the swipe is reported once, at the moment it clears the distance.
  BOOL _swipeReported;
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
    // A vertical drag belongs to the sheet; a horizontal one turns the avatar, so the engine keeps
    // it. The recognizer only begins for the vertical case and cancels the engine's touch then.
    UIPanGestureRecognizer *pan = [[UIPanGestureRecognizer alloc]
        initWithTarget:self
                action:@selector(onPan:)];
    pan.delegate = self;
    // Both sides see the touch: the engine turns the avatar on the horizontal delta only
    // (`apply_drag`), and a vertical drag is what moves the sheet.
    pan.cancelsTouchesInView = NO;
    [self addGestureRecognizer:pan];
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

- (BOOL)gestureRecognizerShouldBegin:(UIGestureRecognizer *)recognizer {
  if (![recognizer isKindOfClass:UIPanGestureRecognizer.class]) {
    return YES;
  }
  // `>=`: a diagonal drag moved the sheet and turned the avatar at the same time in 1.x.
  CGPoint velocity = [(UIPanGestureRecognizer *)recognizer velocityInView:self];
  return fabs(velocity.y) >= fabs(velocity.x);
}

- (void)onPan:(UIPanGestureRecognizer *)recognizer {
  if (recognizer.state == UIGestureRecognizerStateBegan) {
    _swipeReported = NO;
    return;
  }
  if (recognizer.state != UIGestureRecognizerStateChanged &&
      recognizer.state != UIGestureRecognizerStateEnded) {
    return;
  }
  if (_swipeReported) {
    return;
  }
  CGPoint translation = [recognizer translationInView:self];
  if (fabs(translation.y) < kSwipeDistance) {
    return;
  }
  if (!_eventEmitter) {
    return;
  }
  _swipeReported = YES;
  auto emitter = std::static_pointer_cast<const DclGodotSurfaceEventEmitter>(_eventEmitter);
  emitter->onSwipe(
      {.direction = static_cast<int>(translation.y > 0 ? -1 : 1)});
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
