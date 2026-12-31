import {
  ATTACHMENT_ACCEPT,
  type Attachment,
  attachmentFileType,
  attachmentPreview,
  attachmentUrl,
} from "@rl-one/domain";
import { AlertCircleIcon, CameraIcon, FileIcon, ImagePlusIcon, XIcon } from "lucide-react";
import { type ClipboardEvent, type DragEvent, useEffect, useRef, useState } from "react";
import { fileRefusal } from "@/components/app/record-files";
import { Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { uploadAttachmentFile } from "@/rpc/attachments";

/** A file picked for a request that isn't sent yet, with its thumbnail when it is a picture. */
interface ChosenFile {
  readonly id: number;
  readonly name: string;
  readonly file: File;
  readonly preview: string | null;
}

const isPicture = (contentType: string | undefined) =>
  contentType !== undefined && attachmentPreview(contentType) === "image";

const forget = (chosen: ReadonlyArray<ChosenFile>) => {
  for (const c of chosen) if (c.preview !== null) URL.revokeObjectURL(c.preview);
};

/**
 * Pictures and files picked while a request is written. A file is kept with a record, and the
 * request has no number until it is sent, so they wait here and `upload` saves them after.
 */
export function useChosenFiles() {
  const [chosen, setChosen] = useState<ReadonlyArray<ChosenFile>>([]);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  const [dragging, setDragging] = useState(false);
  const count = useRef(0);
  const latest = useRef(chosen);
  latest.current = chosen;
  useEffect(() => () => forget(latest.current), []);

  const add = (files: ReadonlyArray<File>, pasted = false) => {
    const refused: Array<string> = [];
    const added: Array<ChosenFile> = [];
    for (const file of files) {
      const why = fileRefusal(file);
      if (why !== null) {
        refused.push(why);
        continue;
      }
      count.current += 1;
      const id = count.current;
      added.push({
        id,
        // Every pasted screenshot is called image.png: number them, so they can be told apart.
        name: pasted ? file.name.replace(/^image(?=\.\w+$)/, `Picture ${id}`) : file.name,
        file,
        preview: isPicture(attachmentFileType(file.name)?.contentType)
          ? URL.createObjectURL(file)
          : null,
      });
    }
    setProblems(refused);
    if (added.length > 0) setChosen((prev) => [...prev, ...added]);
  };

  return {
    chosen,
    problems,
    dragging,
    add,
    remove: (id: number) => {
      forget(chosen.filter((c) => c.id === id));
      setChosen(chosen.filter((c) => c.id !== id));
    },
    clear: () => {
      forget(latest.current);
      count.current = 0;
      setChosen([]);
      setProblems([]);
      setDragging(false);
    },
    /** Saves them to the request, and answers with what couldn't be saved and why. */
    upload: async (requestNo: number, onFile: (index: number) => void) => {
      const failed: Array<string> = [];
      for (const [i, { name, file }] of chosen.entries()) {
        onFile(i);
        const result = await uploadAttachmentFile(
          { kind: "designRequest", key: String(requestNo), fileName: name.slice(-200) },
          file,
        );
        if (!result.ok) failed.push(`${name}: ${result.message}`);
      }
      return failed;
    },
    /** For the whole form: a picture can be pasted or dropped anywhere on it. */
    formProps: {
      onPaste: (e: ClipboardEvent) => {
        const files = Array.from(e.clipboardData.files);
        // Text copied from Word or Excel brings a picture of itself along: that is a text paste.
        if (files.length === 0 || e.clipboardData.types.includes("text/plain")) return;
        e.preventDefault();
        add(files, true);
      },
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(false);
        add(Array.from(e.dataTransfer.files));
      },
    },
  };
}

/** Where a new request's pictures and files are added, and what has been added so far. */
export function ChosenFiles({
  files,
  disabled,
}: {
  readonly files: ReturnType<typeof useChosenFiles>;
  readonly disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">Pictures and files</legend>
      <div
        className={cn(
          "grid gap-3 rounded-lg border border-dashed p-3",
          files.dragging && "border-primary bg-primary/5",
        )}
      >
        {files.chosen.length > 0 && (
          <ul aria-label="Pictures and files to send" className="flex flex-wrap gap-3">
            {files.chosen.map((c) => (
              <li key={c.id} className="relative w-24">
                {c.preview === null ? (
                  <div className="bg-muted flex h-24 items-center justify-center rounded-md border">
                    <FileIcon className="text-muted-foreground size-6" />
                  </div>
                ) : (
                  <img
                    src={c.preview}
                    alt={c.name}
                    className="bg-muted h-24 w-full rounded-md border object-cover"
                  />
                )}
                <p className="mt-1 truncate text-xs" title={c.name}>
                  {c.name}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="absolute top-1 right-1 size-6 shadow-sm"
                  aria-label={`Remove ${c.name}`}
                  onClick={() => files.remove(c.id)}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
            <ImagePlusIcon />
            Add pictures or files
          </Button>
          {/* A phone or tablet: straight to the camera. */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="hidden pointer-coarse:inline-flex"
            onClick={() => camera.current?.click()}
          >
            <CameraIcon />
            Take photo
          </Button>
          <p className="text-muted-foreground text-xs pointer-coarse:hidden">
            Or drop them here, or paste a picture with Ctrl+V.
          </p>
        </div>
        {(
          [
            [input, "Pictures and files to add", { accept: ATTACHMENT_ACCEPT, multiple: true }],
            [camera, "Photo to add", { accept: "image/*", capture: "environment" }],
          ] as const
        ).map(([ref, label, props]) => (
          <input
            key={label}
            ref={ref}
            type="file"
            className="sr-only"
            aria-label={label}
            tabIndex={-1}
            {...props}
            onChange={(e) => {
              files.add(Array.from(e.target.files ?? []));
              // So the same file can be picked again after it is removed.
              e.target.value = "";
            }}
          />
        ))}
      </div>
      {files.problems.length > 0 && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-1">
            {files.problems.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </div>
      )}
    </fieldset>
  );
}

/** The pictures on a request, in view beside what it asks for. Nothing when it has none. */
export function RequestPictures({ files }: { readonly files: ReadonlyArray<Attachment> }) {
  const pictures = files.filter((f) => isPicture(f.contentType));
  if (pictures.length === 0) return null;
  return (
    <Section title="Pictures">
      <ul aria-label="Pictures" className="flex flex-wrap gap-3">
        {pictures.map((f) => (
          <li key={f.id} className="max-w-full">
            <a
              href={attachmentUrl(f.id)}
              target="_blank"
              rel="noreferrer"
              title={`Open ${f.fileName}`}
            >
              <img
                src={attachmentUrl(f.id)}
                alt={f.fileName}
                loading="lazy"
                className="bg-muted max-h-80 max-w-full rounded-md border object-contain sm:h-48"
              />
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
