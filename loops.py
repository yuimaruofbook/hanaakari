"""Loop conditioning and adaptive-delta update of Nemotron-Labs Dory2.0, carried over from hidden states to the answer text.

The model's hidden state cannot be reached from outside, so the state s_i is the answer after loop i. Loop 1 is the normal
answer. Each later loop sees the request again (the h_in term) and proposes edits instead of a new answer:

    s_i = s_(i-1) + beta_hat * (r_i - s_(i-1))    beta_hat = (the model's beta for one edit) * (exit gate of this loop)

Text cannot move part of the way, so an edit is applied when beta_hat reaches STEP and dropped otherwise.
"""
import re

K_MAX = 4
STEP = 0.5
EDIT = re.compile(r'<edit beta="?([0-9.]+)"?>\s*<find>(.*?)</find>\s*<replace>(.*?)</replace>\s*</edit>', re.S)


def condition(request, i, k):
    """The message that starts loop i of k: progress tau = i/k and budget kappa = k/K_MAX set what the loop looks for."""
    tau, kappa = i / k, k / K_MAX
    scope = ("This is the last loop. Change only what is certainly wrong; do not restructure." if i == k else
             "More loops follow. Look for the most serious problem first; leave polish to later loops.")
    depth = ("The budget is small: check the final result and the key facts." if kappa <= 0.5 else
             "The budget is large: also check every intermediate step, edge cases and each requirement of the request.")
    return f"""[Refinement loop {i} of {k}: progress tau={tau:.2f}, budget kappa={kappa:.2f}]
The request was:
<request>
{request}
</request>
Your previous message is the current answer. Solve the request again independently, compare, and correct the answer.
{scope} {depth}
Output only the changes, each in this form, with <find> copied exactly from the current answer and long enough to be unique:
<edit beta="0.0-1.0"><find>old text</find><replace>new text</replace></edit>
beta is how sure you are that the change is needed and right. If the answer is already right, output only SETTLED."""


def update(state, reply, i, k):
    """Apply the edits of loop i. Returns the new state and how many edits were applied and proposed."""
    exit_gate = 1 - 0.3 * i / k  # the closer to the end, the surer an edit has to be
    edits = EDIT.findall(reply)
    applied = 0
    for beta, find, replace in edits:
        try:
            step = min(1.0, float(beta)) * exit_gate
        except ValueError:
            continue
        if step >= STEP and find != replace and find.strip() and state.count(find) == 1:
            state = state.replace(find, replace)
            applied += 1
    return state, applied, len(edits)
