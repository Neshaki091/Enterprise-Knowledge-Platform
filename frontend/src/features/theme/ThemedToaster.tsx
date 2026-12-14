import { Toaster } from "sonner";
import { useTheme } from "./theme-context";

/** Toaster dùng đúng theme + token bề mặt, thay vì style mặc định của sonner. */
export function ThemedToaster() {
  const { resolved } = useTheme();
  return (
    <Toaster
      theme={resolved}
      richColors
      closeButton
      position="top-right"
      toastOptions={{
        duration: 4500,
        classNames: {
          toast:
            "rounded-xl border border-hairline bg-popover text-popover-foreground shadow-pop text-sm",
          description: "text-muted-foreground",
        },
      }}
    />
  );
}
