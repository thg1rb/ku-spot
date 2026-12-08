import { useEffect, useRef } from "react";

export function useDepartmentEditorFocus(inEditMode: boolean) {
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const pickerButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (inEditMode) pickerButton.current?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = inEditMode;
  }, [inEditMode]);

  return { editButton, saveButton, pickerButton };
}
