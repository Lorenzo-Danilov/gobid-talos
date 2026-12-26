const MAX_LINK: usize = 2_048;

fn cleaned(target: &str) -> Option<String> {
    let target: String = target.trim().chars().filter(|c| !c.is_control()).collect();
    (!target.is_empty() && target.len() <= MAX_LINK).then_some(target)
}

fn scheme(target: &str) -> Option<&str> {
    let end = target.find([':', '/', '?', '#'])?;
    target[end..].starts_with(':').then(|| &target[..end])
}

pub fn web(target: &str) -> Option<String> {
    let target = cleaned(target)?;
    let scheme = scheme(&target)?.to_ascii_lowercase();
    let rest = &target[scheme.len()..];
    match scheme.as_str() {
        "http" | "https" if rest.starts_with("://") && rest.len() > 3 => Some(format!("{scheme}{rest}")),
        "mailto" if rest.len() > 1 => Some(format!("{scheme}{rest}")),
        _ => None,
    }
}

pub fn page(target: &str) -> Option<String> {
    let target = cleaned(target)?;
    if scheme(&target).is_some() {
        return web(&target);
    }
    (!target.starts_with(['/', '#', '?']) && !target.contains(['\\', ':'])).then_some(target)
}
