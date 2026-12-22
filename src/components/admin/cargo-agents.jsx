"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/bag-detail";
import { bagRequest } from "@/components/admin/bag-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

// The cargo agents airline booking requests and payment receipts are emailed to (Settings).

function Field({ label, htmlFor, children, className = "" }) {
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}


function AgentDialog({ agent, onOpenChange, onSaved }) {
  const [form, setForm] = useState({
    name: agent?.name ?? "",
    to: agent?.to.join(", ") ?? "",
    cc: agent?.cc.join(", ") ?? "",
    airports: agent?.airports.join(", ") ?? "",
  });
  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function save() {
    await bagRequest(agent ? `/api/bookings/agents/${agent.id}` : "/api/bookings/agents", {
      method: agent ? "PATCH" : "POST",
      body: form,
    });
    onSaved();
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={agent ? `Edit ${agent.name}` : "Add a cargo agent"}
      description="Booking requests and payment receipts are emailed to these addresses."
      confirmLabel="Save agent"
      disabled={!form.name.trim() || !form.to.trim()}
      onConfirm={save}
    >
      <Field label="Name (used in “Dear … Team”)" htmlFor="agent-name">
        <Input id="agent-name" placeholder="ASI" value={form.name} onChange={set("name")} />
      </Field>
      <Field label="To" htmlFor="agent-to">
        <Textarea id="agent-to" rows={2} placeholder="ops@example.com" value={form.to} onChange={set("to")} />
      </Field>
      <Field label="CC (optional)" htmlFor="agent-cc">
        <Textarea id="agent-cc" rows={2} placeholder="pricing@example.com, name@example.com" value={form.cc} onChange={set("cc")} />
      </Field>
      <Field label="Departure airports it handles (optional)" htmlFor="agent-airports">
        <Input id="agent-airports" placeholder="YYZ" value={form.airports} onChange={set("airports")} />
      </Field>
      <p className="text-xs text-muted-foreground">Separate addresses and airport codes with commas. A new booking picks the agent that handles its departure airport.</p>
    </ConfirmDialog>
  );
}

function AgentList({ agents, onChanged }) {
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  return (
    <div className="grid gap-3">
      <Button className="w-fit" onClick={() => setEditing("new")}>
        <Plus aria-hidden="true" />
        Add agent
      </Button>
      {!agents.length && (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No cargo agents yet. Add the agent you book flights with (e.g. ASI).
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {agents.map((agent) => (
          <Card key={agent.id} size="sm">
            <CardHeader className="flex flex-row items-start justify-between gap-2">
              <div className="grid gap-1">
                <CardTitle>{agent.name}</CardTitle>
                <CardDescription>{agent.airports.length ? `Departures from ${agent.airports.join(", ")}` : "Any departure airport"}</CardDescription>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${agent.name}`} onClick={() => setEditing(agent)}>
                  <Pencil />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${agent.name}`} onClick={() => setRemoving(agent)}>
                  <Trash2 />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="grid gap-1 text-sm break-all">
              <p>
                <span className="text-muted-foreground">To </span>
                {agent.to.join(", ")}
              </p>
              {agent.cc.length > 0 && (
                <p>
                  <span className="text-muted-foreground">CC </span>
                  {agent.cc.join(", ")}
                </p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {editing && (
        <AgentDialog
          agent={editing === "new" ? null : editing}
          onOpenChange={(open) => !open && setEditing(null)}
          onSaved={onChanged}
        />
      )}
      {removing && (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`Remove ${removing.name}?`}
          description="Existing bookings keep their copy of the agent's details."
          confirmLabel="Remove agent"
          onConfirm={async () => {
            await bagRequest(`/api/bookings/agents/${removing.id}`, { method: "DELETE" });
            onChanged();
          }}
        />
      )}
    </div>
  );
}

export function CargoAgents() {
  const [state, setState] = useState({ status: "loading", agents: [] });

  const reload = useCallback(async () => {
    try {
      const result = await bagRequest("/api/bookings/agents");
      setState({ status: "ready", agents: result.agents });
    } catch (error) {
      setState((current) => ({ ...current, status: "error", error: error.message }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    bagRequest("/api/bookings/agents")
      .then((result) => !cancelled && setState({ status: "ready", agents: result.agents }))
      .catch((error) => !cancelled && setState({ status: "error", agents: [], error: error.message }));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Card id="cargo-agents" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>Cargo agents</CardTitle>
        <CardDescription>Airline booking requests and payment receipts are emailed to these agents.</CardDescription>
      </CardHeader>
      <CardContent>
        {state.status === "loading" ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : state.status === "error" ? (
          <p role="alert" className="text-sm text-status-bad">Couldn&apos;t load cargo agents: {state.error}</p>
        ) : (
          <AgentList agents={state.agents} onChanged={reload} />
        )}
      </CardContent>
    </Card>
  );
}
