import { Schema } from "effect"
import { UiSchema } from "effect/ui"

/** The steps between the visitor's click and a running Golem, in order. */
export const steps = ["download", "unpack", "start", "connect"] as const

/** `loaded` and `total` are bytes, and `total` is 0 while it is not known. `kept` is whether an earlier visit left the file here. */
export const Progress = Schema.Struct({ step: Schema.Literals(steps), loaded: Schema.Number, total: Schema.Number, kept: Schema.Boolean })
export type Progress = typeof Progress.Type

export const Status = UiSchema.TaggedEnum({
  Idle: {},
  Starting: { progress: Progress },
  Ready: { seconds: Schema.Number },
  Failed: { reason: Schema.String }
})
export type Status = typeof Status.Type
