import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { ApiError, get, post, send } from "../api.ts";

interface Grant {
  id: string;
  name: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

interface World {
  id: string;
  state: "planned" | "open" | "running" | "paused" | "closed";
  arm: string;
  values: Record<string, string>;
  size: number;
  people: number;
  seats: number;
  opensAt: string;
  arrivalsCloseAt: string;
  closesAt: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString();
const moment = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const STATES: Record<World["state"], string> = {
  planned: "Not open yet",
  open: "Open, taking arrivals",
  running: "Running",
  paused: "Paused",
  closed: "Closed",
};

/**
 * A study's commons grants and the worlds made with them. A grant lets something outside Truman
 * make worlds for this study, so only a person makes one, here. See ADR 110.
 */
export function CommonsPage() {
  const { studyId } = useParams({ from: "/studies/$studyId/commons" });
  const client = useQueryClient();
  const base = `/admin/studies/${studyId}`;
  const grants = useQuery({
    queryKey: ["commons-grants", studyId],
    queryFn: () => get<{ grants: Grant[] }>(`${base}/commons-grants`),
  });
  const worlds = useQuery({
    queryKey: ["commons-worlds", studyId],
    queryFn: () => get<{ worlds: World[] }>(`${base}/worlds`),
  });
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () =>
      post<Grant & { token: string }>(`${base}/commons-grants`, {
        name: name.trim(),
        ...(days ? { days: Number(days) } : {}),
      }),
    onSuccess: (grant) => {
      setMade(grant.token);
      setName("");
      setDays("");
      client.invalidateQueries({ queryKey: ["commons-grants", studyId] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => send("DELETE", `${base}/commons-grants/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ["commons-grants", studyId] }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) {
      create.mutate();
    }
  };

  return (
    <main className="page page-narrow space-y-4">
      <p className="text-sm">
        <Link to="/" className="underline">
          Studies
        </Link>
      </p>
      <h1 className="text-2xl font-semibold">Commons</h1>
      <p className="text-sm text-stone-700">
        A commons grant lets something outside Truman make worlds for this study and, once seats are
        added, put accounts in them that participants will meet. Give it only to software you run or
        trust. You can revoke it at any time.
      </p>

      <form onSubmit={submit} className="card flex flex-wrap items-end gap-2 p-3">
        <label className="flex min-w-48 flex-1 flex-col text-sm">
          What it's for
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="The Long Commons, on our server"
            maxLength={100}
            className="rounded border border-stone-300 px-2 py-1"
          />
        </label>
        <label className="flex w-36 flex-col text-sm">
          Days it lasts
          <input
            type="number"
            min={1}
            max={365}
            step={1}
            value={days}
            onChange={(event) => setDays(event.target.value)}
            placeholder="Until revoked"
            className="rounded border border-stone-300 px-2 py-1"
          />
        </label>
        <button
          type="submit"
          disabled={!name.trim() || create.isPending}
          className="btn btn-primary disabled:opacity-50"
        >
          Make a grant
        </button>
      </form>
      {create.isError && (
        <p role="alert" className="text-sm text-red-700">
          {create.error instanceof ApiError ? create.error.message : "That didn't work. Try again."}
        </p>
      )}

      {made && (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm"
        >
          <p className="font-semibold">Copy this now. It won't be shown again.</p>
          <code data-testid="new-grant" className="block break-all rounded bg-white p-2">
            {made}
          </code>
          <p>Keep it like a password, in the settings of whatever will use it.</p>
          <div className="flex gap-3">
            <button
              type="button"
              className="underline"
              onClick={() => navigator.clipboard.writeText(made)}
            >
              Copy
            </button>
            <button type="button" className="underline" onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </div>
      )}

      <section aria-label="This study's grants" className="card overflow-x-auto">
        {grants.data?.grants.length === 0 && (
          <p className="p-6 text-center text-sm text-stone-600">This study has no grants.</p>
        )}
        {(grants.data?.grants.length ?? 0) > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">What it's for</th>
                <th scope="col">Made</th>
                <th scope="col">Lasts until</th>
                <th scope="col">Last used</th>
                <th scope="col" aria-label="Revoke" />
              </tr>
            </thead>
            <tbody>
              {grants.data?.grants.map((grant) => (
                <tr key={grant.id}>
                  <td className="font-medium">{grant.name}</td>
                  <td className="text-stone-600">{day(grant.createdAt)}</td>
                  <td className="text-stone-600">
                    {grant.expiresAt ? day(grant.expiresAt) : "Until revoked"}
                  </td>
                  <td className="text-stone-600">
                    {grant.lastUsedAt ? day(grant.lastUsedAt) : "Not used yet"}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => revoke.mutate(grant.id)}
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <h2 className="text-lg font-semibold">Worlds made for this study</h2>
      <section aria-label="Worlds made for this study" className="card overflow-x-auto">
        {worlds.data?.worlds.length === 0 && (
          <p className="p-6 text-center text-sm text-stone-600">
            None yet. Whatever holds a grant makes them.
          </p>
        )}
        {(worlds.data?.worlds.length ?? 0) > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">State</th>
                <th scope="col">Condition</th>
                <th scope="col">Values</th>
                <th scope="col">People</th>
                <th scope="col">Seats</th>
                <th scope="col">Opens</th>
                <th scope="col">Arrivals close</th>
                <th scope="col">Closes</th>
              </tr>
            </thead>
            <tbody>
              {worlds.data?.worlds.map((world) => (
                <tr key={world.id}>
                  <td className="font-medium">{STATES[world.state]}</td>
                  <td>{world.arm}</td>
                  <td className="text-stone-600">
                    {Object.entries(world.values)
                      .map(([key, value]) => `${key}: ${value}`)
                      .join(", ") || "None"}
                  </td>
                  <td>
                    {world.people} of {world.size}
                  </td>
                  <td>{world.seats}</td>
                  <td className="text-stone-600">{moment(world.opensAt)}</td>
                  <td className="text-stone-600">{moment(world.arrivalsCloseAt)}</td>
                  <td className="text-stone-600">{moment(world.closesAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
