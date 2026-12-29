import React, { useRef, useState } from "react";
import { Box, Text, useInput } from "ink";

export type SelectItem = { label: string; value: string };

// Replaces ink-select-input, whose highlight gets stuck on the second item with ink 7:
// its key handler keeps reading old state. The ref always holds the current position.
export function SelectList({ items, onSelect }: { items: SelectItem[]; onSelect: (item: SelectItem) => void }) {
  const index = useRef(0);
  const [selected, setSelected] = useState(0);

  useInput((input, key) => {
    if (key.return) { onSelect(items[index.current]!); return; }
    const step = key.downArrow || input === "j" ? 1 : key.upArrow || input === "k" ? -1 : 0;
    if (!step) return;
    index.current = (index.current + step + items.length) % items.length;
    setSelected(index.current);
  });

  return (
    <Box flexDirection="column">
      {items.map((item, i) => (
        <Text key={item.value} color={i === selected ? "cyan" : undefined}>
          {i === selected ? "❯ " : "  "}{item.label}
        </Text>
      ))}
    </Box>
  );
}
