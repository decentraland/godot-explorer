module.exports.getActiveVideoStreams = async function (body) {
    const streams = await Deno.core.ops.op_get_active_video_streams();
    return {
        streams: JSON.parse(JSON.stringify(streams))
    };
}
