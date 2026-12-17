class_name GatewayLaunch

## Selects the gateway deployment `DclUrls` resolves services against, from `--gateway` or
## the `gateway` deeplink param.


## `--gateway` wins over the deeplink, which is honored on non-production builds only.
## Returns true when the selected gateway changed.
static func select(deep_link: DclParseDeepLink) -> bool:
	var gateway: String = Global.cli.gateway
	if gateway.is_empty() and not Global.is_production():
		gateway = deep_link.gateway
	if gateway.is_empty():
		return false

	var previous := DclGlobal.get_dcl_gateway()
	DclGlobal.set_dcl_gateway(gateway)
	var current := DclGlobal.get_dcl_gateway()
	if current == previous:
		return false
	print("[GATEWAY] Services resolve against ", current)
	return true


## A deeplink that changes the gateway of a running session restarts it at the lobby.
## Returns true when that restart was triggered.
static func switch_running_session(deep_link: DclParseDeepLink) -> bool:
	if not select(deep_link):
		return false
	Global.sign_out()
	return true
