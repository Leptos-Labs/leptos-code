import { Mode } from "@leptos/code/mode"
import { createMemo, createResource } from "solid-js"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"

const OWN = ""

/** Which model looks at what auto mode wants to do. */
export function DialogCheckModel() {
  const client = useClient()
  const data = useData()
  const dialog = useDialog()
  const location = useLocation()
  const toast = useToast()
  const rpc = client.api.rpc(Mode.Definition)
  const options = () => ({ location: location.ref ?? data.location.default() })
  const [current] = createResource(() =>
    rpc.getCheck({}, options()).then(({ model }) => (model ? `${model.providerID}/${model.id}` : OWN)),
  )

  const choose = (model: Mode.CheckModel | null, name: string) => {
    dialog.clear()
    rpc
      .setCheck({ model }, options())
      .then(() => toast.show({ message: `Auto mode is checked by ${name}`, variant: "success" }), toast.error)
  }
  const choices = createMemo(() => [
    { value: OWN, title: "The model of the session", onSelect: () => choose(null, "the model of the session") },
    ...(data.location.model.list(location.ref) ?? []).map((model) => ({
      value: `${model.providerID}/${model.id}`,
      title: model.name,
      onSelect: () => choose({ providerID: model.providerID, id: model.id }, model.name),
    })),
  ])
  return (
    <DialogSelect<string>
      options={choices()}
      title="Which model checks auto mode"
      current={current() ?? OWN}
      flat={true}
    />
  )
}
