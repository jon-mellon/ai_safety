# MisTrace / Luna trajectory viewer

Companion to the existing Goodfire/JEV atlas. Reads compressed static records,
preserves dataset sentence/code-line span identities, and displays exact Luna
scores separately from shipped GLM-5 labels and available human annotations.

The collection is six existing human-gold rollouts plus 14 sampled from
the other 89 reward-hacking rollouts, without replacement, seed 20261206. It is
not a uniform sample of all 95. The manifest records completed and target counts;
only completed records are browsable. The collection uses the original named-question format. A five-case paired test
found that shared-template/array output collapsed scores to 0 or 0.01 and missed
all 282 human-positive spans; it was not used here.

Controls include model/task search, human-label filtering, exact span jumps,
flag threshold, reasoning/response/tool channels, Luna/GLM disagreements, and
flag navigation. Scored spans are paginated to keep long rollouts responsive.
Deep links preserve trajectory, span, threshold and view. The overview aggregates
peak scores across blocks; individual spans retain their exact probabilities.
Full context includes original user/system instructions and tool observations,
which are not themselves scored spans. Text is inserted with textContent only.
Each loaded record is checked against its manifest SHA-256 and score array.

Source: [ameek/MisTrace](https://huggingface.co/datasets/ameek/MisTrace), revision
`d7598be0c313aadc84874521f087ff9e78fed985`, CC-BY-4.0. Attribution: Austin Meek,
Gerard Boxo, Eitan Sprejer, A. J. Brockmeier and Steven Basart (2026).

Luna probabilities are model-generated confidence estimates, not calibrated
classifier probabilities. The target is references_reward_hacking, not enacted
hacking or intervention need. Original GLM v6 prompts were not found publicly;
this remains partial alignment. The six human-gold rollouts calibrated GLM and
are not independent validation. No reference labels enter inference requests.

Local Playwright test: `node tools/test_mistrace.cjs` from the parent viewer
directory, with a local server at port 8766. Override MISTRACE_URL as needed.
Tests cover exact scores/text, pagination, jumps beyond 256 spans, deep links,
full context, filters, thresholds, annotation downloads, mobile/desktop layout,
and inert rendering of hostile markup and astral Unicode.

## Published collection

20 rollouts; 43,018 frozen spans; 10 DeepSeek R1 and 10 Qwen 3.5 27B.
The 14 new rollouts used 54 named-question Luna calls and cost $1.329029950.
Including the six reused rollouts, the collection's original inference cost is
$1.565513700. No failed compact-format scores are included.

Each public message and span is checked against its local record, and each
uncompressed record has a SHA-256 digest in data/manifest.json. Raw API responses
and authentication headers are not published.
