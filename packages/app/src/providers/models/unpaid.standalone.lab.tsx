import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { onMount } from "solid-js"
import { DialogLabRuntime } from "@/lab/dialog-runtime"
import { DialogSelectModelUnpaid } from "./unpaid"

// With no free models on offer, the dialog is the "add a provider" step: it lists providers, not models.
function SelectModelWithoutProviders() {
  const dialog = useDialog()

  const open = () => dialog.show(() => <DialogSelectModelUnpaid />)

  onMount(open)

  return (
    <Button variant="neutral" onClick={open}>
      Open select model dialog
    </Button>
  )
}

export default {
  title: "App/Dialogs/Select Model",
  id: "app-dialog-select-model",
  render: () => (
    <DialogLabRuntime>
      <SelectModelWithoutProviders />
    </DialogLabRuntime>
  ),
}

export const WithoutProviders = {}
