//! Plan generation and dependency ordering (SDD §4/§5, P05/P08/T03).
//!
//! The planner validates the dependency graph (rejecting cycles *before* a link
//! is saved — A08) and produces an ordered, revisable plan. Each [`PlanStep`]
//! carries an [`StepAction`] so the "launch summary" can separate what will be
//! run, reused or skipped.

use crate::domain::Dependency;
use crate::id::Id;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

/// Why a plan could not be produced.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum PlanError {
    #[error("dependency cycle detected involving profile {0}")]
    Cycle(String),
    #[error("dependency refers to unknown profile {0}")]
    UnknownProfile(String),
}

/// What the plan intends to do with a target in this run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StepAction {
    /// Start a fresh process for this profile.
    Start,
    /// Reuse a compatible process that is already running.
    Reuse,
}

/// One ordered entry of the launch plan.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanStep {
    pub profile: Id,
    pub action: StepAction,
    /// Profiles this one waits on (already earlier in the order).
    pub waits_on: Vec<Id>,
}

/// Validate the dependency graph and return a topological order (providers
/// before consumers). `already_running` marks profiles whose compatible process
/// is live, so the plan reuses them instead of starting new ones.
///
/// `requested` is the set of profiles the user asked to start; the returned plan
/// includes them plus any providers they transitively depend on.
pub fn build_plan(
    requested: &[Id],
    deps: &[Dependency],
    already_running: &BTreeSet<Id>,
) -> Result<Vec<PlanStep>, PlanError> {
    // Adjacency: consumer -> providers it needs.
    let mut providers_of: BTreeMap<String, Vec<Id>> = BTreeMap::new();
    let mut nodes: BTreeSet<String> = BTreeSet::new();

    for r in requested {
        nodes.insert(r.to_string());
    }
    for d in deps {
        nodes.insert(d.consumer_profile.to_string());
        nodes.insert(d.provider_profile.to_string());
        providers_of
            .entry(d.consumer_profile.to_string())
            .or_default()
            .push(d.provider_profile.clone());
    }

    // Collect the closure of profiles reachable from the requested set.
    let mut needed: BTreeSet<String> = BTreeSet::new();
    let mut queue: VecDeque<String> = requested.iter().map(|i| i.to_string()).collect();
    while let Some(n) = queue.pop_front() {
        if !needed.insert(n.clone()) {
            continue;
        }
        if let Some(ps) = providers_of.get(&n) {
            for p in ps {
                queue.push_back(p.to_string());
            }
        }
    }

    // Kahn's algorithm over the needed sub-graph. Edge provider -> consumer, so
    // in-degree counts how many providers a consumer still waits on.
    let mut in_degree: BTreeMap<String, usize> = needed.iter().map(|n| (n.clone(), 0)).collect();
    for (consumer, ps) in &providers_of {
        if !needed.contains(consumer) {
            continue;
        }
        for _p in ps.iter().filter(|p| needed.contains(p.as_str())) {
            *in_degree.get_mut(consumer).unwrap() += 1;
        }
    }

    let mut ready: VecDeque<String> = in_degree
        .iter()
        .filter(|(_, d)| **d == 0)
        .map(|(n, _)| n.clone())
        .collect();

    let mut order: Vec<String> = Vec::new();
    while let Some(n) = ready.pop_front() {
        order.push(n.clone());
        // Relax consumers that depend on n.
        for (consumer, ps) in &providers_of {
            if !needed.contains(consumer) {
                continue;
            }
            if ps.iter().any(|p| p.to_string() == n) {
                let d = in_degree.get_mut(consumer).unwrap();
                *d -= 1;
                if *d == 0 {
                    ready.push_back(consumer.clone());
                }
            }
        }
    }

    if order.len() != needed.len() {
        // A node never reached in-degree 0: it sits on a cycle.
        let on_cycle = needed
            .iter()
            .find(|n| !order.contains(n))
            .cloned()
            .unwrap_or_default();
        return Err(PlanError::Cycle(on_cycle));
    }

    let plan = order
        .into_iter()
        .map(|n| {
            let id = Id::from_string(&n);
            let action = if already_running.contains(&id) {
                StepAction::Reuse
            } else {
                StepAction::Start
            };
            let waits_on = providers_of
                .get(&n)
                .map(|ps| {
                    ps.iter()
                        .filter(|p| needed.contains(p.as_str()))
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            PlanStep {
                profile: id,
                action,
                waits_on,
            }
        })
        .collect();

    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dep(consumer: &Id, provider: &Id) -> Dependency {
        Dependency {
            consumer_profile: consumer.clone(),
            provider_profile: provider.clone(),
            condition: "health".into(),
        }
    }

    #[test]
    fn provider_is_ordered_before_consumer() {
        let front = Id::new();
        let api = Id::new();
        let deps = vec![dep(&front, &api)];
        let plan = build_plan(std::slice::from_ref(&front), &deps, &BTreeSet::new()).unwrap();
        let pos = |id: &Id| plan.iter().position(|s| &s.profile == id).unwrap();
        assert!(
            pos(&api) < pos(&front),
            "the API must start before the front that depends on it"
        );
    }

    #[test]
    fn requesting_consumer_pulls_in_provider() {
        let front = Id::new();
        let api = Id::new();
        let plan = build_plan(
            std::slice::from_ref(&front),
            &[dep(&front, &api)],
            &BTreeSet::new(),
        )
        .unwrap();
        assert_eq!(plan.len(), 2, "the plan includes the transitive provider");
    }

    #[test]
    fn cycle_is_rejected() {
        // A -> B -> A (A08).
        let a = Id::new();
        let b = Id::new();
        let deps = vec![dep(&a, &b), dep(&b, &a)];
        let err = build_plan(std::slice::from_ref(&a), &deps, &BTreeSet::new()).unwrap_err();
        assert!(
            matches!(err, PlanError::Cycle(_)),
            "a dependency cycle must be rejected before saving"
        );
    }

    #[test]
    fn running_provider_is_reused_not_restarted() {
        let front = Id::new();
        let api = Id::new();
        let mut running = BTreeSet::new();
        running.insert(api.clone());
        let plan =
            build_plan(std::slice::from_ref(&front), &[dep(&front, &api)], &running).unwrap();
        let api_step = plan.iter().find(|s| s.profile == api).unwrap();
        assert_eq!(
            api_step.action,
            StepAction::Reuse,
            "a live compatible API is reused (A08 shared service)"
        );
    }
}
