import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { requireAdminAuth } from "@/lib/admin-server/require-admin-auth";
import { requireAdminPermission } from "@/lib/admin-server/admin-permissions";
import { getUserDb } from "@/lib/user-server/get-user-db";
import { sanitizeUser } from "@/lib/user-server/sanitize-user";
import { loadUserDirectoryPage } from "@/lib/admin/user-directory";
import { parsePeriod } from "@/lib/admin/filter-match";

/** List school users (students/faculty/admins) for the admin console. */
export async function GET(request: Request) {
  const auth = await requireAdminAuth(request);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const viewDenied = await requireAdminPermission(auth, "view-users");
  if (viewDenied) {
    return NextResponse.json({ error: viewDenied.error }, { status: viewDenied.status });
  }

  try {
    const { searchParams } = new URL(request.url);

    // Users page: one page of people with the filter bar applied (?page=…).
    if (searchParams.has("page")) {
      const sortParam = searchParams.get("sort");
      const result = await loadUserDirectoryPage(await getUserDb(), {
        page: Math.max(1, Number(searchParams.get("page")) || 1),
        pageSize: Math.min(Math.max(1, Number(searchParams.get("pageSize")) || 5), 50),
        sort: sortParam === "name-asc" || sortParam === "name-desc" ? sortParam : "newest",
        filters: {
          period: parsePeriod(searchParams.get("period")),
          date: String(searchParams.get("date") || "").trim(),
          organization: String(searchParams.get("organization") || "").trim(),
          course: String(searchParams.get("course") || "").trim(),
        },
      });
      return NextResponse.json(result);
    }

    const role = searchParams.get("role");
    const school = (searchParams.get("school") || "").trim();
    const q = (searchParams.get("q") || "").trim().toLowerCase();
    const limit = Math.min(Number(searchParams.get("limit") || 100) || 100, 200);

    const filter: Record<string, unknown> = {};
    const roleKey = String(role || "").trim().toLowerCase();
    if (roleKey === "student" || roleKey === "faculty") {
      const listDenied = await requireAdminPermission(
        auth,
        roleKey === "student" ? "view-student-users" : "view-faculty-users",
      );
      if (listDenied) {
        return NextResponse.json({ error: listDenied.error }, { status: listDenied.status });
      }
    }
    if (role) {
      const roles = role
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      if (roles.length === 1 && (roles[0] === "admins" || roles[0] === "administrator")) {
        filter.role = { $in: ["admin", "super-admin"] };
      } else if (roles.length === 1 && roles[0] === "admin") {
        // Admin directory includes Super Admin accounts
        filter.role = { $in: ["admin", "super-admin"] };
      } else if (roles.length > 1) {
        filter.role = { $in: roles };
      } else {
        filter.role = roles[0];
      }
    }

    // Look up specific people (Certificates filter: each event organizer's organization).
    const emails = String(searchParams.get("emails") || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 200);
    if (emails.length) filter.email = { $in: emails };

    const schoolKey = school.toLowerCase();
    const schoolAliases: Record<string, string[]> = {
      sase: ["sase", "accountancy", "science and education"],
      scemc: [
        "scemc",
        "scmcs",
        "computing",
        "engineering",
        "multimedia",
        "communication",
        "computer",
      ],
      // legacy query key alias
      scmcs: [
        "scemc",
        "scmcs",
        "computing",
        "engineering",
        "multimedia",
        "communication",
        "computer",
      ],
      snahs: ["snahs", "nursing", "allied health"],
      smls: ["smls", "medical laboratory", "laboratory science"],
      sihtm: ["sihtm", "hospitality", "tourism"],
    };
    if (school) {
      const aliases = schoolAliases[schoolKey] || [school];
      filter.school = {
        $regex: aliases.map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
        $options: "i",
      };
    }
    if (q) {
      // Every word must match a field, so "juan dela cruz" finds first + last name;
      // the text is escaped so characters like "(" can't break the query.
      const words = q
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      filter.$and = words.map((word) => ({
        $or: ["email", "firstName", "lastName", "studentNumber", "rfidNumber"].map((field) => ({
          [field]: { $regex: word, $options: "i" },
        })),
      }));
    }

    const db = await getUserDb();
    const collection = db.collection("users");
    const total = await collection.countDocuments(filter);
    const docs = await collection
      // The user lists never show photos (stored inline, tens of KB each).
      .find(filter, { projection: { passwordHash: 0, photoUrl: 0, bannerUrl: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    const users = docs.map((doc) =>
      sanitizeUser(
        doc as {
          _id: ObjectId;
          firstName: string;
          lastName: string;
          studentNumber: string;
          email: string;
          photoUrl?: string;
          bannerUrl?: string;
          role?: string;
          rfidNumber?: string;
          organizationPart?: string;
          organizationRole?: string;
          course?: string;
          school?: string;
          createdAt?: string;
        },
      ),
    );

    return NextResponse.json({ users, total });
  } catch (error) {
    const details = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to load users.", details },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireAdminAuth(request);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const permissionDenied = await requireAdminPermission(auth, "add-users-manually");
  if (permissionDenied) {
    return NextResponse.json({ error: permissionDenied.error }, { status: permissionDenied.status });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const studentNumber = String(body.studentNumber || body.idNumber || "").trim();
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || body.password2 || password);
  const role = String(body.role || "faculty").toLowerCase();

  if (!firstName || !lastName || !email || !studentNumber || !password) {
    return NextResponse.json({ error: "Required account fields are missing." }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
  }
  if (password !== confirmPassword) {
    return NextResponse.json({ error: "Passwords do not match." }, { status: 400 });
  }
  if (role === "admin" || role === "super-admin") {
    if (auth.session.role !== "super-admin") {
      return NextResponse.json({ error: "Only a Super Admin can create admin accounts." }, { status: 403 });
    }
  }

  try {
    const { hashPassword } = await import("@/lib/user-server/password");
    const db = await getUserDb();
    const existing = await db.collection("users").findOne({
      $or: [{ email }, { studentNumber }],
    });
    if (existing) {
      return NextResponse.json({ error: "A user with this email or ID already exists." }, { status: 409 });
    }

    const now = new Date().toISOString();
    const doc = {
      firstName,
      lastName,
      email,
      studentNumber,
      course: String(body.course || "").trim(),
      school: String(body.school || "").trim(),
      organizationPart: String(body.organizationPart || body.organization || "").trim(),
      organizationRole: String(body.organizationRole || body.orgRole || "").trim(),
      rfidNumber: String(body.rfidNumber || body.rfid || "").trim(),
      role: ["student", "faculty", "admin", "super-admin"].includes(role) ? role : "faculty",
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
      createdByEmail: auth.session.email,
    };
    const result = await db.collection("users").insertOne(doc);
    return NextResponse.json(
      {
        user: sanitizeUser({ ...doc, _id: result.insertedId } as Parameters<typeof sanitizeUser>[0]),
        message: "User created.",
      },
      { status: 201 },
    );
  } catch (error) {
    const details = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: "Failed to create user.", details }, { status: 500 });
  }
}
