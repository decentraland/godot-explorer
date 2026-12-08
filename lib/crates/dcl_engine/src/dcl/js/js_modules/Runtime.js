module.exports.getRealm = async function (body) {
    // Ops return objects without a prototype; a scene that turns one into text (`'' + realmInfo`)
    // throws, so the scene gets a JSON copy.
    return {
        realmInfo: JSON.parse(JSON.stringify(Deno.core.ops.op_get_realm()))
    }
}
module.exports.getWorldTime = async function (body) {
    const seconds = Deno.core.ops.op_get_world_time()
    return {
        seconds
    }
}

module.exports.readFile = async function (body) {
    const { hash, url } = Deno.core.ops.op_get_file_url(body.fileName)
    const response = await fetch(url)
    const bytes = await response.bytes()
    const data = new Uint8Array(bytes)
    return {
        content: data,
        hash
    }
}

module.exports.getSceneInformation = async function (body) {
    const sceneInfo = await Deno.core.ops.op_get_scene_information()
    sceneInfo.content = sceneInfo.content.map(item => ({
        hash: item.hash,
        file: item.file
    }))
    return {
        ...sceneInfo,
    }
}

module.exports.getExplorerInformation = async function (body) {
    // Product decision: the Godot explorer is mobile-only, so dev builds must
    // also report 'mobile' — scenes' mobile branches (perf fallbacks etc.) are
    // what real users see. Do NOT "fix" this to report the host platform.
    //
    // BCP-47 app locale (#2707). `configurations.locale` is what current SDKs read;
    // top-level `locale` anticipates the typed protocol field.
    // `systemLocale` is the device's OS locale, read by the SDK's getSystemLanguage().
    const locale = Deno.core.ops.op_get_explorer_locale()
    const systemLocale = Deno.core.ops.op_get_system_locale()
    return {
        agent: 'godot',
        platform: 'mobile',
        locale,
        configurations: { locale, systemLocale }
    }
}
