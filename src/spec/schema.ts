/**
 * JSON Schema for the protocol-style evaluation spec (YAML on disk).
 *
 * Kept as a plain object (not a .json import) so it type-checks with the
 * loader. Only fields the
 * v0.4 protocol names plus one `x-harness` extension block for producer details
 * the protocol deliberately leaves to implementations.
 */

import { VOTE_COUNTS } from "../canon/votes.js";

/** The protocol version a spec must declare; the dashboard shows the same value. */
export const PROTOCOL_VERSION = "0.3";

/**
 * A step id or input name becomes a directory under the run, and an input
 * name a file under `inputs/`: no separators, and neither `.` nor `..`.
 */
const PATH_SAFE = "^(?!\\.\\.?$)[^/\\\\]+$";

/** USD per million tokens, on a candidate or the judge. */
/** A check measure's name (canon/measures.ts MEASURE_NAME), or several of them. */
const MEASURE_PATTERN = "^[a-z][a-z0-9_]{0,39}$";
const MEASURE_REF = {
  anyOf: [
    { type: "string", pattern: MEASURE_PATTERN },
    { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", pattern: MEASURE_PATTERN } },
  ],
};

/**
 * Which pairs the pairwise judge compares (canon/pairing.ts): a scheme name,
 * or an object naming the reference candidate or the Swiss rounds.
 */
const PAIRING_SCHEMES = ["all-pairs", "reference", "swiss", "knockout"];
const PAIRING_SCHEMA = {
  anyOf: [
    { type: "string", enum: PAIRING_SCHEMES },
    {
      type: "object",
      additionalProperties: false,
      required: ["scheme"],
      properties: {
        scheme: { type: "string", enum: PAIRING_SCHEMES },
        reference: { type: "string", minLength: 1 },
        rounds: { type: "integer", minimum: 1 },
      },
    },
  ],
};

/** Tags under titles, in the order a report lists them. */
const TAG_GROUPS = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["title", "tags"],
    properties: {
      title: { type: "string", minLength: 1 },
      tags: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", minLength: 1 } },
    },
  },
};

const PRICE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["input", "output"],
  properties: {
    input: { type: "number", minimum: 0 },
    output: { type: "number", minimum: 0 },
    cache_read: { type: "number", minimum: 0 },
    cache_write: { type: "number", minimum: 0 },
  },
} as const;

export const SPEC_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://57blocks.com/agentic-evaluator/spec-v0.4.schema.json",
  type: "object",
  additionalProperties: false,
  required: ["protocol_version", "run_name", "workflow", "candidates", "evaluators", "execution"],
  // Any other `x-` key is the spec author's (YAML anchors to share, notes):
  // never read by agenteval, so never rejected.
  patternProperties: { "^x-": {} },
  properties: {
    protocol_version: { type: "string", enum: [PROTOCOL_VERSION] },
    run_name: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{1,63}$" },
    /** What this evaluation decides and tests, in a few sentences; the report opens with it. */
    description: { type: "string", minLength: 1 },
    /** What to read the numbers with (an uncalibrated judge, labels nobody confirmed); the report lists them under the description. */
    caveats: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    // Strictly positive: a zero ceiling would start a run that skips every call.
    budget_usd: { type: "number", exclusiveMinimum: 0 },
    workflow: {
      type: "object",
      additionalProperties: false,
      required: ["steps"],
      properties: {
        control_candidate: { type: "string" },
        e2e: {
          type: "object",
          additionalProperties: false,
          properties: {
            inputs: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", pattern: PATH_SAFE } },
            final_checks: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string" } },
            // Per step, in the arms only: a chained step can do far more than
            // on its own inputs (every task, not one).
            steps: {
              type: "object",
              additionalProperties: {
                type: "object",
                additionalProperties: false,
                properties: {
                  max_cost_per_trial_usd: { type: "number", exclusiveMinimum: 0 },
                  maximum_completion_time_seconds: { type: "number", exclusiveMinimum: 0 },
                },
              },
            },
            judge: {
              type: "object",
              additionalProperties: false,
              required: ["rubric_file"],
              properties: {
                rubric_file: { type: "string", minLength: 1 },
                show: { type: "array", items: { type: "string", minLength: 1 } },
                dimensions: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
        steps: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "version", "test_set", "candidate_ids"],
            properties: {
              id: { type: "string", pattern: PATH_SAFE },
              version: { type: "string" },
              /** What this step's candidates do, in a sentence; shown beside the step's id. */
              description: { type: "string", minLength: 1 },
              test_set: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: {
                  id: { type: "string" },
                  /** The inputs to run; with items_file, a subset of its ids (all of them when absent). */
                  inputs: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", pattern: PATH_SAFE } },
                  /** JSONL, task-relative: one line per input (id, input | input_file, expected, tags, split); see src/core/items.ts. */
                  items_file: { type: "string", minLength: 1 },
                  fixture_dir: { type: "string", minLength: 1 },
                  /** JSON, task-relative: { "<input>": { "tags": [...], "split": "dev" } }; the report breaks results down by it. */
                  labels_file: { type: "string", minLength: 1 },
                },
              },
              candidate_ids: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string" } },
              required_checks: { type: "array", uniqueItems: true, items: { type: "string" } },
              judged_dimensions: { type: "array", items: { type: "string" } },
              success_criteria: {
                type: "object",
                additionalProperties: false,
                required: ["mandatory_checks"],
                properties: { mandatory_checks: { type: "string", enum: ["all"] } },
              },
              operating_mode: {
                type: "string",
                enum: [
                  "lowest-cost",
                  "fastest-within-cost-ceiling",
                  "highest-assurance",
                  "judge-preference",
                ],
              },
              /** pick (default): gates and the operating mode choose a candidate. scorecard: report every candidate's results and pick none. */
              decision: { type: "string", enum: ["pick", "scorecard"] },
              eligibility: {
                type: "object",
                additionalProperties: false,
                properties: {
                  minimum_reliability: { type: "number", minimum: 0, maximum: 1 },
                  minimum_required_check_pass_rate: { type: "number", minimum: 0, maximum: 1 },
                  minimum_all_trials_pass_rate: { type: "number", minimum: 0, maximum: 1 },
                  maximum_p95_ms: { type: "number", exclusiveMinimum: 0 },
                  cost_ceiling_per_success_usd: { type: "number", exclusiveMinimum: 0 },
                },
              },
              maximum_completion_time_seconds: { type: "number", exclusiveMinimum: 0 },
              max_cost_per_trial_usd: { type: "number", exclusiveMinimum: 0 },
              concurrency: { type: "integer", minimum: 1 },
              // Over every command candidate's cli.exit_code, for this step.
              exit_code: { type: "string", enum: ["fail", "ignore"] },
              // This step's judging; the judge model stays evaluators.judge.model.
              judge: {
                type: "object",
                additionalProperties: false,
                properties: {
                  rubric_file: { type: "string", minLength: 1 },
                  methods: { type: "array", items: { type: "string", enum: ["pairwise-swap", "absolute-1-5"] } },
                  pairing: PAIRING_SCHEMA,
                  votes: { type: "integer", enum: [...VOTE_COUNTS] },
                  show: { type: "array", items: { type: "string", minLength: 1 } },
                  dimensions: { type: "array", items: { type: "string" } },
                },
              },
              producer: { type: "string", enum: ["prompt", "codegen"] },
              prompt_file: { type: "string" },
              rubric_file: { type: "string" },
              input_from: { type: "string" },
              handoff: { type: "string", enum: ["text", "workdir"] },
            },
          },
        },
      },
    },
    candidates: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string", pattern: "^[a-z0-9][a-z0-9.-]*$" },
          adapter: { type: "string", enum: ["model-api", "codegen", "agent-cli"] },
          model: { type: "string" },
          provider_route: { type: "string" },
          base_url: { type: "string", pattern: "^https?://" },
          api_key_env: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" },
          prompt_file: { type: "string", minLength: 1 },
          system: { type: "string", minLength: 1 },
          price: PRICE_SCHEMA,
          generation_settings: {
            type: "object",
            additionalProperties: false,
            properties: {
              temperature: { type: "number", minimum: 0, maximum: 2 },
              max_tokens: { type: "integer", minimum: 1 },
              top_p: { type: "number", exclusiveMinimum: 0, maximum: 1 },
              seed: { type: "integer" },
              stop: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
              reasoning_effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
            },
          },
          cli: {
            type: "object",
            additionalProperties: false,
            required: ["argv"],
            properties: {
              argv: { type: "array", minItems: 1, items: { type: "string" } },
              env: { type: "object", additionalProperties: { type: "string" } },
              image: { type: "string", minLength: 1 },
              network: { type: "string", enum: ["none", "bridge"] },
              memory: { type: "string", minLength: 1 },
              cpus: { type: "string", minLength: 1 },
              reports_usage: { oneOf: [{ type: "boolean" }, { type: "string", enum: ["tokens"] }] },
              trace: { type: "string", enum: ["atif", "claude-code"] },
              version_files: { type: "array", items: { type: "string", minLength: 1 } },
              exit_code: { type: "string", enum: ["fail", "ignore"] },
              provider_error_exit: { type: "integer", minimum: 1, maximum: 255 },
              home: { type: "string", enum: ["host", "isolated"] },
            },
          },
        },
      },
    },
    evaluators: {
      type: "object",
      additionalProperties: false,
      properties: {
        required_checks: {
          type: "object",
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            required: ["kind"],
            properties: {
              kind: { type: "string", enum: ["tsc", "command", "findings-match"] },
              /** tsc only. */
              scaffold_dir: { type: "string" },
              /** command only: program + args, run in the trial work dir. */
              argv: { type: "array", minItems: 1, items: { type: "string" } },
              /** command only: files hashed into the evaluator version. */
              version_files: { type: "array", items: { type: "string" } },
              /** command only: `isolated` runs the check with an empty HOME (src/isolated-home.ts). */
              home: { type: "string", enum: ["host", "isolated"] },
              timeout_seconds: { type: "number", exclusiveMinimum: 0 },
              /** findings-match only: lines a finding may sit from a defect's range and still match (default 3). */
              line_tolerance: { type: "integer", minimum: 0 },
              /** findings-match only: a match also needs the finding's category to equal the defect's (default false). */
              require_category: { type: "boolean" },
              /** findings-match only: the model that decides ambiguous locations and unflagged claims. */
              llm_fallback: {
                type: "object",
                additionalProperties: false,
                required: ["model"],
                properties: {
                  model: { type: "string", minLength: 1 },
                  provider_route: { type: "string", enum: ["openrouter", "anthropic", "openai", "openai-compatible"] },
                  base_url: { type: "string", pattern: "^https?://" },
                  api_key_env: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" },
                  price: PRICE_SCHEMA,
                  /** "all": judge every finding against every defect; location is only a hint (default "ambiguous"). */
                  judge: { type: "string", enum: ["ambiguous", "all"] },
                },
              },
              /** What a pass means, in one sentence; the report shows it beside the pass rate. */
              description: { type: "string", minLength: 1 },
              /** Which of the check's measures a scorecard leads with, and how its slices are grouped (canon/headline.ts). */
              report: {
                type: "object",
                additionalProperties: false,
                required: ["headline"],
                properties: {
                  headline: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      required: ["label", "measure"],
                      properties: {
                        label: { type: "string", minLength: 1 },
                        /** A measure the check reports, or several summed. */
                        measure: MEASURE_REF,
                        /** Makes it a share: `measure` out of this measure, or of these summed. */
                        of: MEASURE_REF,
                        /** Only the inputs carrying this tag. */
                        tag: { type: "string", minLength: 1 },
                        by_slice: { type: "boolean" },
                      },
                    },
                  },
                  slice_groups: TAG_GROUPS,
                  /** The per-input table under titles: inputs carrying `tag`, and what a pass means for them. */
                  input_groups: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      required: ["tag", "title", "pass"],
                      properties: { tag: { type: "string", minLength: 1 }, title: { type: "string", minLength: 1 }, pass: { type: "string", minLength: 1 } },
                    },
                  },
                  /** For a check that reports parts: the section's title, and how the parts' tags are grouped. */
                  parts: {
                    type: "object",
                    additionalProperties: false,
                    required: ["title"],
                    properties: { title: { type: "string", minLength: 1 }, tag_groups: TAG_GROUPS },
                  },
                },
              },
              /** Rules over the trace a command candidate leaves (`cli.trace`), judged after the check itself. */
              trace: {
                type: "object",
                additionalProperties: false,
                properties: {
                  tool_used: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      required: ["name"],
                      properties: {
                        name: { type: "string", minLength: 1 },
                        min: { type: "integer", minimum: 0 },
                        max: { type: "integer", minimum: 0 },
                      },
                    },
                  },
                  tool_order: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      required: ["first", "then"],
                      properties: { first: { type: "string", minLength: 1 }, then: { type: "string", minLength: 1 } },
                    },
                  },
                  max_tool_calls: { type: "integer", minimum: 0 },
                  max_turns: { type: "integer", minimum: 0 },
                  max_repeated_failures: { type: "integer", minimum: 0 },
                },
              },
            },
          },
        },
        human: {
          type: "object",
          additionalProperties: false,
          required: ["rubric_file"],
          properties: {
            rubric_file: { type: "string", minLength: 1 },
            /** What the reviewer is asked to do, in plain words; the first thing the review page shows. */
            instructions: { type: "string", minLength: 1 },
            method: { type: "string", enum: ["pairwise"] },
            show: { type: "array", items: { type: "string", minLength: 1 } },
            dimensions: { type: "array", items: { type: "string", minLength: 1 } },
          },
        },
        judge: {
          type: "object",
          additionalProperties: false,
          required: ["model", "rubric_file"],
          properties: {
            model: { type: "string" },
            provider_route: { type: "string", enum: ["openrouter", "anthropic", "openai", "openai-compatible"] },
            base_url: { type: "string", pattern: "^https?://" },
            api_key_env: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" },
            price: PRICE_SCHEMA,
            /** The judge's reply cap and reasoning effort; sampling is the harness's (evaluator-settings.ts). */
            generation_settings: {
              type: "object",
              additionalProperties: false,
              properties: {
                max_tokens: { type: "integer", minimum: 1 },
                reasoning_effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
              },
            },
            rubric_file: { type: "string" },
            methods: {
              type: "array",
              items: { type: "string", enum: ["pairwise-swap", "absolute-1-5"] },
            },
            pairing: PAIRING_SCHEMA,
            votes: { type: "integer", enum: [...VOTE_COUNTS] },
            show: { type: "array", items: { type: "string", minLength: 1 } },
          },
        },
      },
    },
    execution: {
      type: "object",
      additionalProperties: false,
      required: ["trials_per_case"],
      properties: {
        trials_per_case: { type: "integer", minimum: 1 },
        concurrency: { type: "integer", minimum: 1 },
        benchmark_mode: { type: "string", enum: ["capability-neutral", "production-realistic"] },
        cache_mode: { type: "string", enum: ["cold", "warm", "both"] },
        minimum_meaningful_difference: { type: ["number", "null"] },
        early_stop: { type: "boolean" },
        /** How long the run waits out a network outage before letting calls fail; 0 turns pausing off. Default 600. */
        outage_wait_seconds: { type: "integer", minimum: 0 },
        /** Consecutive provider errors that halt the run; null turns the halt off. Default 10. */
        max_consecutive_provider_errors: { type: ["integer", "null"], minimum: 1 },
        /** Consecutive unanswered calls (timeouts and provider errors) across two or more candidates that halt the run; null turns it off. Default 10. */
        max_consecutive_timeouts: { type: ["integer", "null"], minimum: 1 },
        /** Consecutive trials whose required check could not grade (evaluator_error) that halt the run; null turns it off. Default 10. */
        max_consecutive_evaluator_errors: { type: ["integer", "null"], minimum: 1 },
      },
    },
    "x-harness": {
      type: "object",
      additionalProperties: false,
      required: ["producer"],
      properties: {
        producer: { type: "string", enum: ["prompt", "codegen"] },
        prompt_file: { type: "string" },
        default_temperature: { type: "number", minimum: 0, maximum: 2 },
        /** Set true only when the same-vendor judge is a deliberate, documented choice. */
        allow_same_vendor_judge: { type: "boolean" },
      },
    },
  },
} as const;
