import type { ComposerRequest } from "@/components/archive/composer-context";
import {
  buildIntakeCaption,
  installLaunchQueueConsumer,
  onPwaIntake,
} from "@/lib/pwa-intake";
import { useEffect } from "react";

/**
 * Bridges OS launches into the drop composer.
 *
 * Mounted by `ComposerProvider`, so it exists on every authenticated screen and
 * has `openComposer` in reach. Two wires:
 *
 *   • `launchQueue` — files the OS opened into the app (file handlers), plus a
 *     second launch while a window is already running (`focus-existing`).
 *   • `stagePwaIntake` — share-target and protocol launches routed through
 *     `/share` and `/open`.
 *
 * Both land as a single composer request: the first file becomes the drop's
 * attachment, any extras are added to the same queue, and the shared text or
 * link becomes the caption.
 */
export function PwaIntakeBridge({
  onIntake,
}: {
  onIntake: (request: ComposerRequest) => void;
}) {
  useEffect(() => installLaunchQueueConsumer(), []);

  useEffect(
    () =>
      onPwaIntake((intake) => {
        const caption = buildIntakeCaption(intake);
        onIntake({
          files: intake.files,
          caption: caption.length > 0 ? caption : undefined,
        });
      }),
    [onIntake],
  );

  return null;
}
