# HumanEval

`HumanEval.jsonl.gz` is the official dataset from
[openai/human-eval](https://github.com/openai/human-eval): 164 Python problems, each with a
prompt, a canonical solution and its own test function. Vendored unmodified, MIT licensed
(see LICENSE).

BenchPanel runs every problem, always — 164 model calls per benchmark, four at a time, each
candidate executed in a throwaway `python3` subprocess against the problem's official tests.
