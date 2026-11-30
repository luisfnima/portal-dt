import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, KeyRound, ListChecks, Plus, Save, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { EmptyState, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, NativeSelect, Switch, SwitchRow } from "@/components/ui/form";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogHeader, useConfirm } from "@/components/ui/overlay";

type Picked = { id: string; input: number | null; output: number | null };
type Provider = {
  id: string;
  name: string;
  kind: "gemini" | "anthropic" | "openai";
  baseUrl: string;
  custom: boolean;
  keySet: boolean;
  enabled: boolean;
  shareClientData: boolean;
  models: Picked[];
};
type View = { providers: Provider[]; presets: { id: string; name: string; keyUrl: string }[]; active: { provider: string; model: string } };
type Available = { id: string; label: string; price: { input: number; output: number; estimated?: boolean } | null };

const KEY = ["admin", "ai-providers"];
const invalidate = [KEY, ["ai"]];
const CUSTOM = "custom";

/** Administración → Inteligencia artificial: API de las IA que se pueden elegir en AI DreamTeam */
export function AiProvidersPage() {
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/ai-proveedores") });
  const [adding, setAdding] = React.useState(false);
  return (
    <>
      <PageHeader
        title="Inteligencia artificial"
        description="Las API de IA que se pueden elegir en AI DreamTeam. Las claves se guardan cifradas y nunca se vuelven a mostrar."
        actions={
          <Button onClick={() => setAdding(true)} disabled={!data}>
            <Plus /> Agregar IA
          </Button>
        }
      />
      {error ? (
        <Card className="p-6 text-sm text-destructive">{(error as Error).message}</Card>
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : data.providers.length ? (
        <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
          {data.providers.map((p) => (
            <ProviderCard key={p.id} p={p} activeModel={data.active.provider === p.id ? data.active.model : null} keyUrl={data.presets.find((x) => x.id === p.id)?.keyUrl} />
          ))}
        </div>
      ) : (
        <EmptyState icon={Sparkles} title="Todavía no hay ninguna IA" description="Agrega la API de una IA para usar el chat AI DreamTeam." />
      )}
      {data && adding && <AddDialog view={data} onClose={() => setAdding(false)} />}
    </>
  );
}

function KeyInput({ value, onChange, isSet }: { value: string; onChange: (v: string) => void; isSet?: boolean }) {
  return (
    <div className="relative">
      <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="password" value={value} onChange={(e) => onChange(e.target.value)} placeholder={isSet ? "•••••••••••••" : "Pega aquí la API key"} autoComplete="new-password" className="pl-9" />
    </div>
  );
}

function AddDialog({ view, onClose }: { view: View; onClose: () => void }) {
  const free = view.presets.filter((p) => !view.providers.some((x) => x.id === p.id));
  const [preset, setPreset] = React.useState(free[0]?.id ?? CUSTOM);
  const [name, setName] = React.useState("");
  const [baseUrl, setBaseUrl] = React.useState("");
  const [key, setKey] = React.useState("");
  const { run, pending } = useAction();
  const custom = preset === CUSTOM;
  const keyUrl = free.find((p) => p.id === preset)?.keyUrl;
  const save = async () => {
    const body = custom ? { type: "custom", name, baseUrl, key } : { type: "preset", preset, key };
    if (await run(() => api.post("/ai-proveedores", body), { success: "IA agregada. Prueba la clave y elige sus modelos.", invalidate })) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader title="Agregar IA" description="Empieza sin acceso a datos de clientes; puedes cambiarlo después." />
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Proveedor">
            <NativeSelect value={preset} onChange={(e) => setPreset(e.target.value)}>
              {free.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value={CUSTOM}>Otra IA (compatible con OpenAI)</option>
            </NativeSelect>
          </Field>
          {custom && (
            <>
              <Field label="Nombre">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Como se verá en el selector" maxLength={60} />
              </Field>
              <Field label="URL de la API" hint="La dirección base que da el proveedor; suele terminar en /v1. La clave y los datos consultados se envían a esta dirección: usa solo la oficial.">
                <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.proveedor.com/v1" inputMode="url" />
              </Field>
            </>
          )}
          <Field label="API key" hint={keyUrl ? `Se crea en ${keyUrl}` : undefined}>
            <KeyInput value={key} onChange={setKey} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={pending} disabled={!key.trim() || (custom && (!name.trim() || !baseUrl.trim()))}>
              <Plus /> Agregar
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProviderCard({ p, activeModel, keyUrl }: { p: Provider; activeModel: string | null; keyUrl?: string }) {
  const { run, pending } = useAction();
  const test = useAction();
  const confirm = useConfirm();
  const [key, setKey] = React.useState("");
  const [name, setName] = React.useState(p.name);
  const [baseUrl, setBaseUrl] = React.useState(p.baseUrl);
  const [available, setAvailable] = React.useState<Available[] | null>(null);
  const url = `/ai-proveedores/${p.id}`;
  const put = (body: object, success: string) => run(() => api.put(url, body), { success, invalidate });
  const changed = !!key.trim() || (p.custom && (name.trim() !== p.name || baseUrl.trim() !== p.baseUrl));

  const loadModels = async () => {
    const list = await test.run(() => api.post<Available[]>(`${url}/modelos`));
    if (!list) return;
    if (!list.length) toast.warning("La clave funciona, pero no se encontraron modelos de conversación");
    else toast.success(`La clave funciona: ${list.length} modelos disponibles`);
    setAvailable(list);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex w-full items-start justify-between gap-4">
          <div className="grid gap-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              {p.name}
              {!p.keySet ? <Badge variant="warning" dot>Falta la clave</Badge> : p.enabled ? <Badge variant="success" dot>Activa</Badge> : <Badge variant="outline">Desactivada</Badge>}
              {activeModel && <Badge variant="brand">En uso: {activeModel}</Badge>}
            </CardTitle>
            <CardDescription>{p.custom ? p.baseUrl : p.models.length ? `${p.models.length} modelo${p.models.length === 1 ? "" : "s"} para elegir en el chat` : "Todos sus modelos se pueden elegir en el chat"}</CardDescription>
          </div>
          <Switch checked={p.enabled} disabled={pending} aria-label={`Activar ${p.name}`} onCheckedChange={(v) => void put({ enabled: v }, v ? `${p.name} activada` : `${p.name} desactivada`)} />
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        {p.custom && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </Field>
            <Field label="URL de la API" hint="Si la cambias, escribe de nuevo la API key.">
              <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} inputMode="url" />
            </Field>
          </div>
        )}
        <Field label="API key" hint={p.keySet ? "Guardada y cifrada. Escribe solo si quieres reemplazarla." : keyUrl ? `Se crea en ${keyUrl}` : undefined}>
          <KeyInput value={key} onChange={setKey} isSet={p.keySet} />
        </Field>
        <SwitchRow
          title="Puede recibir datos de clientes"
          description="Nombres, documentos, últimos dígitos del teléfono y enlaces de audio. Si está apagado, el portal los quita antes de enviar. Lo que se escribe en el chat siempre se envía."
          checked={p.shareClientData}
          disabled={pending}
          onCheckedChange={async (v) => {
            if (v && !(await confirm({ title: `¿Enviar datos de clientes a ${p.name}?`, description: "Podrá recibir nombres, documentos, últimos dígitos del teléfono y enlaces de audio de clientes cuando una pregunta los necesite.", confirmText: "Permitir" }))) return;
            void put({ shareClientData: v }, v ? "Puede recibir datos de clientes" : "Ya no recibe datos de clientes");
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            loading={pending}
            disabled={!changed}
            onClick={async () => {
              const body = { ...(key.trim() ? { key } : {}), ...(p.custom ? { name, baseUrl } : {}) };
              if (await put(body, "Cambios guardados")) setKey("");
            }}
          >
            <Save /> Guardar
          </Button>
          <Button variant="outline" loading={test.pending} disabled={!p.keySet || !!key.trim()} title={key.trim() ? "Guarda primero la clave nueva" : undefined} onClick={() => void loadModels()}>
            <CheckCircle2 /> Probar y elegir modelos
          </Button>
          <Button
            variant="ghost"
            className="ml-auto text-destructive"
            onClick={async () => {
              if (await confirm({ title: `¿Quitar ${p.name}?`, description: "Se borra su API key y deja de aparecer en el chat. El consumo registrado se conserva.", confirmText: "Quitar", destructive: true }))
                void run(() => api.del(url), { success: `${p.name} eliminada`, invalidate });
            }}
          >
            <Trash2 /> Quitar
          </Button>
        </div>
      </CardContent>
      {available && <ModelsDialog p={p} available={available} onClose={() => setAvailable(null)} />}
    </Card>
  );
}

type Row = { input: string; output: string };
const toText = (n: number | null | undefined) => (n == null ? "" : String(n));
const toPrice = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));

function ModelsDialog({ p, available, onClose }: { p: Provider; available: Available[]; onClose: () => void }) {
  const { run, pending } = useAction();
  const [q, setQ] = React.useState("");
  const [picked, setPicked] = React.useState<Map<string, Row>>(() => new Map(p.models.map((m) => [m.id, { input: toText(m.input), output: toText(m.output) }])));
  // Gemini usa la tabla del panel de consumo y DeepSeek sus precios oficiales: aquí solo se escriben los de las demás
  const ownPrices = p.id !== "gemini" && p.id !== "deepseek";
  // Los elegidos que el proveedor ya no ofrece se muestran igual, para poder quitarlos
  const all: Available[] = [...available, ...p.models.filter((m) => !available.some((a) => a.id === m.id)).map((m) => ({ id: m.id, label: "Ya no figura en la lista del proveedor", price: null }))];
  const term = q.trim().toLowerCase();
  const shown = all.filter((m) => !term || m.id.toLowerCase().includes(term) || m.label.toLowerCase().includes(term));
  const set = (id: string, row: Row | null) =>
    setPicked((prev) => {
      const next = new Map(prev);
      if (row) next.set(id, row);
      else next.delete(id);
      return next;
    });
  const invalid = [...picked.values()].some((r) => [r.input, r.output].some((s) => s.trim() !== "" && !(Number(s.replace(",", ".")) >= 0)));
  const save = async () => {
    const models: Picked[] = [...picked].map(([id, r]) => ({ id, input: toPrice(r.input), output: toPrice(r.output) }));
    const ok = await run(() => api.put(`/ai-proveedores/${p.id}`, { models }), {
      success: models.length ? `${models.length} modelos disponibles en el chat` : "Todos los modelos disponibles en el chat",
      invalidate,
    });
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-48px)] max-w-2xl grid-rows-[auto_auto_minmax(0,1fr)_auto]">
        <DialogHeader
          title={`Modelos de ${p.name}`}
          description={`Marca los que se podrán elegir en AI DreamTeam. Si no marcas ninguno, aparecen todos.${ownPrices ? " Precio en US$ por millón de tokens, para estimar el gasto; déjalo vacío si no lo sabes." : ""}`}
        />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar entre ${all.length} modelos…`} aria-label="Buscar modelo" />
        <ul className="grid content-start gap-px overflow-y-auto rounded-lg border bg-border">
          {shown.map((m) => {
            const row = picked.get(m.id);
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 bg-card px-3 py-2">
                <label className="flex min-w-0 flex-1 basis-56 cursor-pointer items-center gap-3">
                  <Checkbox checked={!!row} onCheckedChange={(v) => set(m.id, v === true ? { input: ownPrices ? toText(m.price?.input) : "", output: ownPrices ? toText(m.price?.output) : "" } : null)} />
                  <span className="grid min-w-0">
                    <span className="truncate text-13 font-medium">{m.id}</span>
                    {m.label !== m.id && <span className="truncate text-xs text-muted-foreground">{m.label}</span>}
                  </span>
                </label>
                {row && ownPrices && (
                  <span className="flex items-center gap-2">
                    <Input value={row.input} onChange={(e) => set(m.id, { ...row, input: e.target.value })} inputMode="decimal" placeholder="Entrada" aria-label={`Precio de entrada de ${m.id}`} className="h-8 w-24" />
                    <Input value={row.output} onChange={(e) => set(m.id, { ...row, output: e.target.value })} inputMode="decimal" placeholder="Salida" aria-label={`Precio de salida de ${m.id}`} className="h-8 w-24" />
                  </span>
                )}
              </li>
            );
          })}
          {!shown.length && <li className="bg-card px-3 py-6 text-center text-13 text-muted-foreground">No hay modelos con ese nombre.</li>}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{invalid ? "Revisa los precios: deben ser números" : picked.size ? `${picked.size} elegidos (máximo 60)` : "Ninguno elegido: aparecen todos"}</span>
          <span className="flex gap-2">
            {picked.size > 0 && (
              <Button variant="ghost" onClick={() => setPicked(new Map())}>
                Desmarcar todos
              </Button>
            )}
            <Button onClick={() => void save()} loading={pending} disabled={invalid || picked.size > 60}>
              <ListChecks /> Guardar modelos
            </Button>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
