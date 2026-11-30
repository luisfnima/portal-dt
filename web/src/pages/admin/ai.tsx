import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, KeyRound, ListChecks, Pencil, Plus, RefreshCw, Save, Sparkles, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { cn, formatDateTime } from "@/lib/utils";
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

type Balance = {
  id: string;
  name: string;
  /** real = de su cuenta · estimated = saldo escrito menos el gasto · none = sin indicar · unavailable = no se pudo consultar */
  source: "real" | "estimated" | "none" | "unavailable";
  remaining: number | null;
  /** Con cuánto se considera llena la barra: el saldo escrito o, si es real, el más alto visto desde la última recarga */
  amount: number | null;
  spent: number | null;
  since: string | null;
  at: string | null;
  unpriced: number;
};
type Balances = { total: number | null; items: Balance[] };

const KEY = ["admin", "ai-providers"];
const BALANCES_KEY = ["admin", "ai-balances"];
const invalidate = [KEY, BALANCES_KEY, ["ai"]];
/** Por debajo de este monto (US$) se avisa que conviene recargar */
const LOW = 1;
const money = (n: number) => `US$ ${n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
        <div className="grid gap-6">
          <BalancesCard />
          <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
            {data.providers.map((p) => (
              <ProviderCard key={p.id} p={p} activeModel={data.active.provider === p.id ? data.active.model : null} keyUrl={data.presets.find((x) => x.id === p.id)?.keyUrl} />
            ))}
          </div>
        </div>
      ) : (
        <EmptyState icon={Sparkles} title="Todavía no hay ninguna IA" description="Agrega la API de una IA para usar el chat AI DreamTeam." />
      )}
      {data && adding && <AddDialog view={data} onClose={() => setAdding(false)} />}
    </>
  );
}

const useBalances = () => useQuery({ queryKey: BALANCES_KEY, queryFn: () => api.get<Balances>("/ai-proveedores/saldos"), refetchInterval: 60_000 });

/** Cuánto saldo queda en total; el de cada IA está en su tarjeta */
function BalancesCard() {
  const { data, error, isFetching, refetch } = useBalances();
  if (error && !data) return <Card className="p-6 text-sm text-destructive">{(error as Error).message}</Card>;
  if (!data) return <Skeleton className="h-28" />;
  const missing = data.items.filter((b) => b.remaining === null).length;
  const estimated = data.items.some((b) => b.source === "estimated");
  return (
    <Card className="flex flex-wrap items-end justify-between gap-4 p-5">
        <div className="grid gap-1">
          <p className="flex items-center gap-2 text-13 text-muted-foreground">
            <Wallet className="size-4" /> Saldo total disponible
          </p>
          <p className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{data.total === null ? "—" : money(data.total)}</p>
          <p className="text-xs text-muted-foreground">
            {data.total === null ? "Escribe el saldo de cada IA para ver el total." : estimated ? "Aproximado: incluye saldos estimados." : "Consultado en las cuentas."}
            {missing > 0 && data.total !== null && ` No incluye ${missing} IA sin saldo.`}
          </p>
        </div>
        <Button variant="outline" loading={isFetching} onClick={() => void refetch()}>
          <RefreshCw /> Consultar saldos
        </Button>
    </Card>
  );
}

/** Dónde se ve el saldo verdadero cuando el proveedor no permite consultarlo */
const BILLING: Record<string, { label: string; url: string }> = { gemini: { label: "Ver saldo real en Google AI Studio → Billing", url: "https://aistudio.google.com" } };

/** Saldo de una IA con su barra: se vacía a medida que se gasta */
function BalanceBar({ p }: { p: Provider }) {
  const { data, error, isFetching, refetch } = useBalances();
  const [editing, setEditing] = React.useState(false);
  const b = data?.items.find((x) => x.id === p.id);
  if (error && !data) return <p className="rounded-lg border p-4 text-13 text-destructive">{(error as Error).message}</p>;
  if (!b) return <Skeleton className="h-32" />;
  const known = b.remaining !== null;
  const left = known && b.amount ? Math.min(Math.max(b.remaining! / b.amount, 0), 1) : 0;
  const percent = Math.round(left * 100);
  const low = known && b.remaining! < LOW;
  const tone = low || left <= 0.1 ? "bg-destructive" : left <= 0.3 ? "bg-warning" : "bg-success";
  const billing = BILLING[p.id];
  return (
    <section className="grid gap-2.5 rounded-lg border bg-muted/30 p-4" aria-label={`Saldo de ${p.name}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="grid gap-1">
          <span className="flex flex-wrap items-center gap-2 text-13 text-muted-foreground">
            <Wallet className="size-4" /> Saldo disponible
            {b.source === "real" ? <Badge variant="success">Real</Badge> : b.source === "estimated" ? <Badge variant="outline">Estimado</Badge> : null}
            {low && <Badge variant="danger">{b.remaining! > 0 ? "Saldo bajo" : "Sin saldo"}</Badge>}
          </span>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className={cn("text-2xl leading-tight font-semibold tracking-tight tabular-nums", low && "text-destructive")}>{known ? money(b.remaining!) : "—"}</span>
            {known && b.amount !== null && <span className="text-13 text-muted-foreground tabular-nums">de {money(b.amount)}</span>}
          </span>
        </div>
        <Button variant="ghost" size="icon-sm" loading={isFetching} onClick={() => void refetch()} aria-label={`Consultar saldo de ${p.name}`} title={b.source === "estimated" ? "Volver a calcular el saldo" : "Consultar el saldo ahora"}>
          {!isFetching && <RefreshCw />}
        </Button>
      </div>
      {known ? (
        <div className="flex items-center gap-3">
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Saldo restante de ${p.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            {/* Si queda algo, siempre se ve aunque sea un poco */}
            <div className={cn("h-full rounded-full transition-[width]", tone)} style={{ width: `${b.remaining! > 0 ? Math.max(left * 100, 2) : 0}%` }} />
          </div>
          <span className="w-10 text-right text-13 font-medium tabular-nums">{left > 0 && percent === 0 ? "<1" : percent === 100 && left < 1 ? ">99" : percent}%</span>
        </div>
      ) : (
        <div className="h-2.5 rounded-full border border-dashed" aria-hidden />
      )}
      <p className="text-xs text-muted-foreground tabular-nums">{balanceDetail(b)}</p>
      {b.unpriced > 0 && <p className="text-xs text-warning">{b.unpriced === 1 ? "1 pregunta no se descontó" : `${b.unpriced} preguntas no se descontaron`} porque su modelo no tiene precio.</p>}
      {(b.source === "estimated" || b.source === "none") && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button variant="outline" size="sm" onClick={() => setEditing(true)} aria-label={`${b.source === "none" ? "Poner" : "Actualizar"} saldo de ${p.name}`}>
            <Pencil /> {b.source === "none" ? "Poner saldo" : "Actualizar saldo"}
          </Button>
          {billing && (
            <a href={billing.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-brand underline-offset-2 hover:underline">
              {billing.label} <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      )}
      {editing && <BalanceDialog b={b} onClose={() => setEditing(false)} />}
    </section>
  );
}

function balanceDetail(b: Balance) {
  if (b.source === "real") return "Consultado en su cuenta; puede tardar unos minutos en reflejar lo último. La barra llena es el saldo más alto visto desde la última recarga.";
  if (b.source === "unavailable") return "No se pudo consultar su cuenta. Revisa la API key o intenta de nuevo.";
  if (b.source === "none") return "Escribe el saldo que ves en la web del proveedor.";
  const when = b.at ? `desde el ${formatDateTime(b.at)}` : `desde el ${b.since!.split("-").reverse().join("/")}`;
  // Los gastos de centavos se muestran con más decimales para que no parezcan cero
  const spent = b.spent! > 0 && b.spent! < 0.01 ? `US$ ${b.spent!.toFixed(4)}` : money(b.spent!);
  return `${money(b.amount!)} menos ${spent} de gasto estimado ${when}`;
}

function BalanceDialog({ b, onClose }: { b: Balance; onClose: () => void }) {
  const [value, setValue] = React.useState("");
  const { run, pending } = useAction();
  const amount = Number(value.trim().replace(",", "."));
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;
  const save = async () => {
    if (!valid) return;
    if (await run(() => api.put(`/ai-proveedores/${b.id}/saldo`, { amount }), { success: `Saldo de ${b.name} actualizado`, invalidate })) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader title={`Saldo de ${b.name}`} description="Escribe el saldo que ves ahora en la web del proveedor. El portal descuenta desde este momento solo lo que gaste AI DreamTeam; si usas la clave en otro lugar, vuelve a actualizarlo." />
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Saldo disponible ahora (US$)" hint="Usa punto o coma solo para los decimales, por ejemplo 8.75">
            <Input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder="0.00" autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={pending} disabled={!valid}>
              <Save /> Guardar saldo
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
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
        <BalanceBar p={p} />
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
