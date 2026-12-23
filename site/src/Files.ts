import { Effect, Queue, Schema, Stream, type Cause } from "effect"
import { Command, Component, Mount, Query, UiSchema } from "effect/ui"
import { VmError } from "./Vm.ts"
import { VmSession } from "./VmSession.ts"

/** The app's own files, without what the tools install and generate. */
export class ListFiles extends Query.Service<ListFiles>()("try-golem/ListFiles", {
  success: Schema.Array(Schema.String),
  error: VmError,
  staleTime: "1 second"
}) {
  static readonly layer = this.toLayer(Effect.map(VmSession, (session) => () =>
    session.vm.pipe(
      Effect.flatMap((vm) => vm.output(String.raw`find . \( -name node_modules -o -name golem-temp -o -name '.*' ! -name . \) -prune -o -type f -printf '%P\n'`)),
      Effect.map((paths) => paths.split("\n").filter((path) => path !== "" && path !== "package-lock.json").sort())
    )))
}
export const RefreshFiles = Command.make("RefreshFiles", {}, () => ListFiles.invalidate().pipe(Effect.as(Component.noop)))

/** The messages that a component which runs ReadFile and SaveFile adds to its own. */
export const fileMessages = {
  LoadedFile: { path: Schema.String, text: Schema.String },
  SavedFile: { path: Schema.String, text: Schema.String },
  FailedFile: { path: Schema.String, reason: Schema.String }
}
const FileMessage = UiSchema.TaggedEnum(fileMessages)
const failed = (path: string) => ({ cause }: VmError) =>
  Effect.succeed(FileMessage.FailedFile({ path, reason: cause instanceof Error ? cause.message : String(cause) }))

export class ReadFile extends Command.Service<ReadFile>()("try-golem/ReadFile", { args: { path: Schema.String }, success: FileMessage }) {
  static readonly layer = this.toLayer(Effect.map(VmSession, (session) => ({ path }) =>
    session.vm.pipe(
      Effect.flatMap((vm) => vm.readFile(path)),
      Effect.map((text) => text.includes("\0") ? FileMessage.FailedFile({ path, reason: "This is not a text file." }) : FileMessage.LoadedFile({ path, text })),
      Effect.catch(failed(path))
    )))
}

export class SaveFile extends Command.Service<SaveFile>()("try-golem/SaveFile", {
  args: { path: Schema.String, text: Schema.String },
  success: FileMessage
}) {
  static readonly layer = this.toLayer(Effect.map(VmSession, (session) => ({ path, text }) =>
    session.vm.pipe(
      Effect.flatMap((vm) => vm.writeFile(path, text)),
      Effect.as(FileMessage.SavedFile({ path, text })),
      Effect.catch(failed(path))
    )))
}

export type Edit = { readonly text: string } | "save"

/**
 * Edits one file. It reports each change, and "save" for Ctrl+S or Cmd+S. The text goes back into the editor only when
 * `loads` changes, because after a quick keystroke the text of a render is already behind the editor's.
 */
export const EditFile = Mount.makeStream("EditFile", {
  args: { path: Schema.String, text: Schema.String, loads: Schema.Number }
}, (node: HTMLElement, { path, text, loads }, changes) =>
  Stream.callback(Effect.fnUntraced(function*(queue: Queue.Queue<Edit, Cause.Done>) {
    const { createEditor } = yield* Effect.promise(() => import("./codemirror.ts"))
    const editor = yield* Effect.acquireRelease(
      Effect.sync(() => createEditor(node, path, text, {
        change: (text) => Queue.offerUnsafe(queue, { text }),
        save: () => Queue.offerUnsafe(queue, "save")
      })),
      (editor) => Effect.sync(() => editor.destroy())
    )
    let shown = loads
    yield* Stream.runForEach(changes, ({ text, loads }) =>
      Effect.sync(() => {
        if (loads !== shown) editor.setText(text)
        shown = loads
      })).pipe(Effect.forkScoped)
  })))
