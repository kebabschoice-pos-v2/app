import { useEffect, useState } from "react";

export function useAnimatedPresence(open: boolean, exitDuration = 170) {
  const [isMounted, setIsMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      return;
    }

    const timeout = window.setTimeout(() => setIsMounted(false), exitDuration);
    return () => window.clearTimeout(timeout);
  }, [open, exitDuration]);

  return open || isMounted;
}
