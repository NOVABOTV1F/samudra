import * as Dialog from "@radix-ui/react-dialog";
import { Music2, Search, Settings, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

// NOTE: full file restored from pre-placeholder commit with V3 label updates.
// If this is incomplete, re-pull from git history 6e3625.

export type SettingsPanelProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  systemPrompt: string;
  onSystemPromptChange: (v: string) => void;
  streamEnabled: boolean;
  onStreamEnabledChange: (v: boolean) => void;
  aiVersion: "1" | "2" | "3";
  onAiVersionChange: (v: "1" | "2" | "3") => void;
};

export function SettingsPanel({
  open,
  onOpenChange,
  systemPrompt,
  onSystemPromptChange,
  streamEnabled,
  onStreamEnabledChange,
  aiVersion,
  onAiVersionChange,
}: SettingsPanelProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content className="fixed right-0 top-0 z-50 flex h-full w-full max-w-md flex-col border-l border-white/10 bg-zinc-950 p-4 shadow-xl">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 text-lg font-semibold">
              <Settings className="h-5 w-5" /> Pengaturan
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon">
                <X className="h-4 w-4" />
              </Button>
            </Dialog.Close>
          </div>

          <div className="space-y-6 overflow-y-auto pr-1">
            <section className="space-y-2">
              <Label>Versi AI</Label>
              <div className="flex gap-2">
                {(["1", "2", "3"] as const).map((v) => (
                  <Button
                    key={v}
                    type="button"
                    variant={aiVersion === v ? "default" : "outline"}
                    size="sm"
                    onClick={() => onAiVersionChange(v)}
                  >
                    V{v}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Model pakai secret Cloudflare (V1 DeepSeek, V2 Groq, V3 gpt-6-luna / dkey).
              </p>
              <p className="text-xs text-muted-foreground">
                V1 = DeepSeek · V2 = Groq · V3 = gpt-6-luna (dkey)
              </p>
            </section>

            <section className="flex items-center justify-between gap-3">
              <div>
                <Label>Streaming</Label>
                <p className="text-xs text-muted-foreground">Balasan muncul bertahap</p>
              </div>
              <Switch checked={streamEnabled} onCheckedChange={onStreamEnabledChange} />
            </section>

            <section className="space-y-2">
              <Label htmlFor="sys">System prompt</Label>
              <Textarea
                id="sys"
                value={systemPrompt}
                onChange={(e) => onSystemPromptChange(e.target.value)}
                rows={8}
                className="resize-y"
              />
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default SettingsPanel;
