mod answers;
mod chat;
mod client;
mod enterprise;
mod error;
mod follow;
mod image;
mod link;
mod options;
mod process;
mod server;

pub use chat::{
    Answer, ChatSummary, CommandSummary, ModelState, RewindPoint, RewindScope, RunEnding,
    StepState, StepTarget, Usage,
};
pub use client::{Ask, Talos};
pub use enterprise::{Enterprise, Graph};
pub use error::{Error, Result};
pub use follow::Follow;
pub use image::Image;
pub use options::{Options, Permission, ProgramTool, Question, ToolAnswer};
pub use serde_json::{Value, json};
pub use server::Server;

pub fn ask(text: &str, options: Options) -> Result<Answer> {
    Talos::start(options)?.ask(text)
}
