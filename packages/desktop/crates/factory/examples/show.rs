use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let project = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or("usage: show PROJECT")?;
    let company = talos_factory::load(&project)?;
    for factory in company.factories() {
        println!(
            "{} ({} roles, {} workflows)",
            factory.title,
            factory.roles.len(),
            factory.workflows.len()
        );
        for flow in &factory.workflows {
            let steps: Vec<&str> = flow.steps.iter().map(|step| step.id.as_str()).collect();
            println!("  {}: {}", flow.id, steps.join(" > "));
        }
    }
    for problem in talos_factory::check(&company) {
        println!("{}/{}: {:?}", problem.factory, problem.page, problem.kind);
    }
    Ok(())
}
