import { z } from "zod";
import type { Prisma, SupplierHotelMapStatus } from "@/generated/prisma/client";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { LAYER_SUPPLIERS, type LayerSupplierId } from "@/server/supplier/hotelbeds-layer/config";

// The admin's hotel mapping list for the suppliers behind the supplier layer (owner decisions
// 2026-11-23, Hotelbeds, and 2026-12-25, TBO): "this Expedia property is this supplier-layer hotel
// id". Each supplier has its own links. Nothing is searched with a supplier, and nothing is
// linked by itself, unless an admin approved the link: an added link starts PROPOSED; approve makes it live, reject takes
// it offline, remove deletes it. Every change is one transaction with an audit row. The callers
// are server actions that ran requireAdmin() (TOTP included) and pass the admin's user id.
//
// Candidate suggestions by name and location are not offered: the supplier layer gives its
// hotels as ids only (no names or coordinates), so there is nothing to compare without a new call.

const PAGE_SIZE = 50;
export const MAPPING_NOTE_MAX = 300;
// The layer's own hotel ids: what its API accepts as a hotel id (text, at most 100 characters),
// kept to letters, digits, "-" and "_".
const LAYER_HOTEL_ID = /^[A-Za-z0-9_-]{1,100}$/;
// TBO's ids in the layer are "tbo-<TBO hotel code>": an id of one supplier is never linked for the other.
const TBO_HOTEL_ID = /^tbo-\d{1,12}$/;
const PROPERTY_ID = /^[A-Za-z0-9_-]{1,64}$/;

// The hotels the supplier layer maps today (keys of its config/mappings/hotelbeds.json, as
// deployed on 2026-11-23, and of tbo.json, 13 test hotels in Dubai, 2026-12-25): the page shows
// which of them still have no link here.
export const LAYER_MAPPED_HOTEL_IDS: Record<LayerSupplierId, readonly string[]> = {
  hotelbeds: ["59", "60", "24", "156", "21", "91", "72", "73", "89", "32", "23", "31", "66", "177"],
  tbo: ["tbo-1376565", "tbo-1345318", "tbo-1345320", "tbo-1200255", "tbo-1128760", "tbo-1250333", "tbo-1078234", "tbo-1347149", "tbo-1358855", "tbo-1345321", "tbo-1108025", "tbo-1356271", "tbo-1267547"],
};

function cleanNote(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

const proposeInput = z
  .object({
    supplier: z.enum(LAYER_SUPPLIERS),
    propertyId: z.string().regex(PROPERTY_ID),
    layerHotelId: z.string().trim().regex(LAYER_HOTEL_ID),
    note: z.string().max(MAPPING_NOTE_MAX * 2).transform(cleanNote).pipe(z.string().max(MAPPING_NOTE_MAX)),
  })
  .strict()
  .refine((link) => (link.supplier === "tbo" ? TBO_HOTEL_ID.test(link.layerHotelId) : !/^tbo-/i.test(link.layerHotelId)));

export type HotelMappingRow = {
  id: string;
  supplier: string;
  propertyId: string;
  propertyName: string;
  propertyPlace: string;
  layerHotelId: string;
  status: SupplierHotelMapStatus;
  note: string;
  createdBy: string;
  createdAt: Date;
  approvedBy: string | null;
  approvedAt: Date | null;
};

export async function listHotelMappings(opts: { status?: SupplierHotelMapStatus; cursor?: string } = {}): Promise<{ rows: HotelMappingRow[]; nextCursor: string | null }> {
  const cursor = opts.cursor && /^[a-z0-9]{1,40}$/.test(opts.cursor) ? opts.cursor : undefined;
  const found = await db.supplierHotelMap.findMany({
    where: { ...(opts.status ? { status: opts.status } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { property: { select: { name: true, city: true, countryCode: true } }, createdBy: { select: { email: true } }, approvedBy: { select: { email: true } } },
  });
  const page = found.slice(0, PAGE_SIZE);
  return {
    rows: page.map((row) => ({
      id: row.id,
      supplier: row.supplier,
      propertyId: row.propertyId,
      propertyName: row.property.name,
      propertyPlace: [row.property.city, row.property.countryCode].filter(Boolean).join(", "),
      layerHotelId: row.layerHotelId,
      status: row.status,
      note: row.note,
      createdBy: row.createdBy.email,
      createdAt: row.createdAt,
      approvedBy: row.approvedBy?.email ?? null,
      approvedAt: row.approvedAt,
    })),
    nextCursor: found.length > PAGE_SIZE ? (page[page.length - 1]?.id ?? null) : null,
  };
}

// Which of the layer's mapped hotels of one supplier have no link here yet (any status counts as a link).
export async function unlinkedLayerHotels(supplier: LayerSupplierId): Promise<string[]> {
  const mapped = LAYER_MAPPED_HOTEL_IDS[supplier];
  const linked = await db.supplierHotelMap.findMany({ where: { supplier, layerHotelId: { in: [...mapped] } }, select: { layerHotelId: true } });
  const taken = new Set(linked.map((row) => row.layerHotelId));
  return mapped.filter((id) => !taken.has(id));
}

export type ProposeOutcome = "added" | "invalid" | "property_not_found" | "property_linked" | "layer_hotel_linked";

// "Add a link": a new PROPOSED link. One link per property and one per layer hotel, for each supplier.
export async function proposeHotelMapping(adminId: string, raw: { supplier: unknown; propertyId: unknown; layerHotelId: unknown; note: unknown }): Promise<ProposeOutcome> {
  const parsed = proposeInput.safeParse(raw);
  if (!parsed.success) return "invalid";
  const { supplier, propertyId, layerHotelId, note } = parsed.data;
  try {
    return await db.$transaction(async (tx) => {
      const property = await tx.property.findUnique({ where: { id: propertyId }, select: { id: true } });
      if (!property) return "property_not_found" as const;
      if (await tx.supplierHotelMap.findUnique({ where: { supplier_propertyId: { supplier, propertyId } }, select: { id: true } })) return "property_linked" as const;
      if (await tx.supplierHotelMap.findUnique({ where: { supplier_layerHotelId: { supplier, layerHotelId } }, select: { id: true } })) return "layer_hotel_linked" as const;
      const created = await tx.supplierHotelMap.create({ data: { supplier, propertyId, layerHotelId, note, createdById: adminId }, select: { id: true } });
      await audit(adminId, "hotel-mapping.propose", "SupplierHotelMap", created.id, undefined, { supplier, propertyId, layerHotelId, status: "PROPOSED" }, tx);
      return "added" as const;
    });
  } catch (error) {
    // Added at the same moment by another admin: the unique index decides.
    if ((error as { code?: string }).code === "P2002") return "property_linked";
    throw error;
  }
}

export type DecideOutcome = "approved" | "rejected" | "unchanged" | "not_found";

// Approve (the link goes live: searched from the next search) or reject (never searched).
export async function decideHotelMapping(adminId: string, mappingId: string, decision: "approve" | "reject", now: Date = new Date()): Promise<DecideOutcome> {
  if (typeof mappingId !== "string" || mappingId.length > 40) return "not_found";
  const to: SupplierHotelMapStatus = decision === "approve" ? "APPROVED" : "REJECTED";
  return db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ id: string; status: SupplierHotelMapStatus }[]>`
      SELECT "id", "status" FROM "SupplierHotelMap" WHERE "id" = ${mappingId} FOR UPDATE`;
    if (!row) return "not_found" as const;
    if (row.status === to) return "unchanged" as const;
    const data: Prisma.SupplierHotelMapUpdateInput = to === "APPROVED" ? { status: to, approvedBy: { connect: { id: adminId } }, approvedAt: now } : { status: to, approvedBy: { disconnect: true }, approvedAt: null };
    await tx.supplierHotelMap.update({ where: { id: row.id }, data });
    await audit(adminId, `hotel-mapping.${decision}`, "SupplierHotelMap", row.id, { status: row.status }, { status: to }, tx);
    return decision === "approve" ? ("approved" as const) : ("rejected" as const);
  });
}

// Removes a link (whatever its status): the property is no longer searched with that supplier.
export async function removeHotelMapping(adminId: string, mappingId: string): Promise<"removed" | "not_found"> {
  if (typeof mappingId !== "string" || mappingId.length > 40) return "not_found";
  return db.$transaction(async (tx) => {
    const row = await tx.supplierHotelMap.findFirst({ where: { id: mappingId }, select: { id: true, supplier: true, propertyId: true, layerHotelId: true, status: true } });
    if (!row) return "not_found" as const;
    const removed = await tx.supplierHotelMap.deleteMany({ where: { id: row.id } });
    if (removed.count === 0) return "not_found" as const;
    await audit(adminId, "hotel-mapping.remove", "SupplierHotelMap", row.id, { supplier: row.supplier, propertyId: row.propertyId, layerHotelId: row.layerHotelId, status: row.status }, undefined, tx);
    return "removed" as const;
  });
}
