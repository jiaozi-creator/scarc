# Trust boundaries

Use scarc only in trusted projects. Keep .scarc/ private and ignored in the target repository.
It contains local session fragments, commands and replay output. Review generated Markdown for
sensitive details before committing. New reference files omit session IDs and excerpts.
Previously generated files may still contain them, even after a rule is withdrawn.

Offline compilation does not call a model. With --llm, selected session content can be sent
to the configured endpoint. Inspect .scarc/config.json before enabling it. Studio binds
to loopback and has no user authentication. Do not expose it to other machines.

Replay requires explicit CLI consent to an exact Node script command. The process uses a
limited environment and no shell, but it runs with your OS account and can access files,
network and subprocesses. A worktree is NOT an OS sandbox. Inspect the script, its imports
and the checked-out revision. Use a disposable restricted environment for unfamiliar code.
Studio cannot start replay. Do not use --allow-command on unreviewed repository content.

Report security issues privately via GitHub Security Advisories. Never attach raw session data.

## Model-backed experiments

Only agent-eval --execute sends model tasks. Review all files, instructions, guidance and endpoint
before running. Credentials belong in the environment. Use a disposable VM or container without
secrets and restrict network access separately. Model-generated code is untrusted. Node permission
flags restrict some operations but do not isolate network access or guarantee containment.
The acceptance script executes generated code and must be reviewed. Use dedicated synthetic data.
Do not reuse untrusted worktrees, mount credentials, or publish private logs. The model sees file
contents, task instructions, optional skill guidance and retry history. Calls may be billable.
