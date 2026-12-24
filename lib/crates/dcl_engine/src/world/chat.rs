//! Lines the app says in the chat, as `system`.

use godot::classes::Time;
use godot::prelude::*;

use crate::godot_classes::dcl_global::DclGlobal;

pub const SYSTEM: &str = "system";

/// How the chat draws a system line: its icon and colour. The line travels wrapped in the kind's
/// tag, `[error]Unknown command[/error]`, which the chat reads (`rn/src/hud/chatModel.ts`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Info,
    Error,
    Success,
}

impl Kind {
    fn tag(self) -> &'static str {
        match self {
            Kind::Info => "info",
            Kind::Error => "error",
            Kind::Success => "success",
        }
    }
}

fn tagged(kind: Kind, text: &str) -> String {
    let tag = kind.tag();
    format!("[{tag}]{text}[/{tag}]")
}

pub fn say(kind: Kind, text: &str) {
    let now = Time::singleton().get_unix_time_from_system();
    DclGlobal::singleton()
        .signals()
        .on_chat_message()
        .emit(SYSTEM, &tagged(kind, text), now);
}

/// A translated line; `{name}` placeholders take the `replacements`.
pub fn say_translated(kind: Kind, key: &str, replacements: &VarDictionary) {
    let text = DclGlobal::singleton().tr(key);
    say(
        kind,
        &crate::utils::template::fill_placeholders(&text.to_string(), replacements),
    );
}

/// A translated line with no placeholders.
pub fn say_translated_plain(kind: Kind, key: &str) {
    say(kind, &DclGlobal::singleton().tr(key).to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_travel_wrapped_in_their_kind() {
        assert_eq!(
            tagged(Kind::Error, "Unknown command. Type /help"),
            "[error]Unknown command. Type /help[/error]"
        );
        assert_eq!(tagged(Kind::Info, "a\nb"), "[info]a\nb[/info]");
        assert_eq!(tagged(Kind::Success, ""), "[success][/success]");
    }
}
