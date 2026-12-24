//! Loop conditioning and adaptive-delta update of Nemotron-Labs Dory2.0, carried over from hidden states to the answer text.
//!
//! The model's hidden state cannot be reached from outside, so the state s_i is the answer after loop i. Loop 1 is the
//! normal answer. Each later loop sees the request again (the h_in term) and proposes edits instead of a new answer:
//!
//!     s_i = s_(i-1) + beta_hat * (r_i - s_(i-1))    beta_hat = (the model's beta for one edit) * (exit gate of this loop)
//!
//! Text cannot move part of the way, so an edit is applied when beta_hat reaches STEP and dropped otherwise.
use std::sync::LazyLock;

use regex::Regex;

const K_MAX: f64 = 4.0;
const STEP: f64 = 0.5;
static EDIT: LazyLock<Regex> = LazyLock::new(||
    Regex::new(r#"(?s)<edit beta="?([0-9.]+)"?>\s*<find>(.*?)</find>\s*<replace>(.*?)</replace>\s*</edit>"#).unwrap());

/// The message that starts loop i of k: progress tau = i/k and budget kappa = k/K_MAX set what the loop looks for.
pub fn condition(request: &str, i: u64, k: u64) -> String {
    let (tau, kappa) = (i as f64 / k as f64, k as f64 / K_MAX);
    let scope = if i == k { "This is the last loop. Change only what is certainly wrong; do not restructure." }
        else { "More loops follow. Look for the most serious problem first; leave polish to later loops." };
    let depth = if kappa <= 0.5 { "The budget is small: check the final result and the key facts." }
        else { "The budget is large: also check every intermediate step, edge cases and each requirement of the request." };
    format!("[Refinement loop {i} of {k}: progress tau={tau:.2}, budget kappa={kappa:.2}]
The request was:
<request>
{request}
</request>
Your previous message is the current answer. Solve the request again independently, compare, and correct the answer.
{scope} {depth}
Output only the changes, each in this form, with <find> copied exactly from the current answer and long enough to be unique:
<edit beta=\"0.0-1.0\"><find>old text</find><replace>new text</replace></edit>
beta is how sure you are that the change is needed and right. If the answer is already right, output only SETTLED.")
}

/// Apply the edits of loop i. Returns the new state and how many edits were applied.
pub fn update(state: &str, reply: &str, i: u64, k: u64) -> (String, usize) {
    let exit_gate = 1.0 - 0.3 * i as f64 / k as f64;  // the closer to the end, the surer an edit has to be
    let (mut state, mut applied) = (state.to_string(), 0);
    for edit in EDIT.captures_iter(reply) {
        let (find, replace) = (&edit[2], &edit[3]);
        let Ok(beta) = edit[1].parse::<f64>() else { continue };
        if beta.min(1.0) * exit_gate >= STEP && find != replace && !find.trim().is_empty() && state.matches(find).count() == 1 {
            state = state.replacen(find, replace, 1);
            applied += 1;
        }
    }
    (state, applied)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_only_sure_and_unique_edits() {
        let edit = |beta: &str, find: &str, replace: &str| format!("<edit beta=\"{beta}\"><find>{find}</find><replace>{replace}</replace></edit>");
        let state = "A is 1.\nB is 2.\nB is 2.";
        assert_eq!(update(state, &edit("0.9", "A is 1.", "A is 3."), 2, 2), ("A is 3.\nB is 2.\nB is 2.".into(), 1));
        assert_eq!(update(state, "SETTLED", 2, 2), (state.into(), 0));
        assert_eq!(update(state, &edit("0.9", "B is 2.", "B is 5."), 2, 2).1, 0);  // ambiguous place
        assert_eq!(update(state, &(edit("0.9", "C", "D") + &edit("1.2.3", "A", "Z")), 2, 2).1, 0);
        assert_eq!(update(state, &edit("0.65", "A is 1.", "A is 3."), 2, 4).1, 1);  // halfway: a fairly sure edit is enough
        assert_eq!(update(state, &edit("0.65", "A is 1.", "A is 3."), 4, 4).1, 0);  // last loop: it is not
        assert!(condition("q", 2, 2).contains("tau=1.00, budget kappa=0.50"));
        assert!(condition("q", 2, 4).contains("tau=0.50, budget kappa=1.00"));
    }
}
