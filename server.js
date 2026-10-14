const express = require("express");
const session = require("cookie-session");
const bcrypt = require("bcryptjs");
const db = require("./db");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const UPLOAD_DIR = process.env.VERCEL
  ? path.join("/tmp", "uploads")
  : path.join(__dirname, "uploads");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, "photos"), { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, "videos"), { recursive: true });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
  name: "session",
  keys: [
    process.env.SESSION_SECRET || "change-this-secret-before-production"
  ],
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 1000 * 60 * 60 * 8
}));

app.use("/uploads", express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, "public")));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, file.mimetype.startsWith("video/") ? path.join(UPLOAD_DIR, "videos") : path.join(UPLOAD_DIR, "photos"));
  },
  filename: (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    cb(null, `${Date.now()}-${safe}`);
  }
});




const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 6
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "video/mp4",
      "video/webm"
    ];

    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only JPG, PNG, WEBP, MP4 and WEBM files are allowed."));
    }
  }
});




function auth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Login required" });
  next();
}
function role(...roles) {
  return (req, res, next) => {
    if (!req.session.user || !roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: "Access denied" });
    }
    next();
  };
}

// ---------- AUTH ----------

app.post("/api/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    const cleanName = String(name || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPassword = String(password || "");

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!cleanName || !cleanEmail || !cleanPassword) {
      return res.status(400).json({
        error: "Name, email and password are required."
      });
    }

    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({
        error: "Please enter a valid email address."
      });
    }

    if (cleanPassword.length < 8) {
      return res.status(400).json({
        error: "Password must be at least 8 characters."
      });
    }

    const existing = await db.query(
      "SELECT id FROM public.users WHERE LOWER(email) = $1 LIMIT 1",
      [cleanEmail]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: "An account with this email already exists."
      });
    }

    const user = {
      id: Date.now().toString(),
      name: cleanName,
      email: cleanEmail,
      password: await bcrypt.hash(cleanPassword, 12),
      role: "host"
    };

    await db.query(
      `INSERT INTO public.users (id, name, email, password, role)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, user.name, user.email, user.password, user.role]
    );

    req.session.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };

    res.json({ user: req.session.user });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        error: "An account with this email already exists."
      });
    }

    console.error("Registration error:", error.message);
    res.status(500).json({
      error: "Unable to register right now."
    });
  }
});



app.post("/api/login", async (req, res) => {
  try {
    const cleanEmail = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const result = await db.query(
      `SELECT id, name, email, password, role
       FROM public.users
       WHERE LOWER(email) = $1
       LIMIT 1`,
      [cleanEmail]
    );


    const user = result.rows[0];

    console.log("Login email found:", !!user);
    console.log("Password hash present:", !!user?.password);

    if (user) {
      console.log(
        "Password matches:",
        await bcrypt.compare(password, user.password)
      );
    }

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: "Invalid email or password." });
    }


    req.session.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };

    res.json({ user: req.session.user });
  } catch (error) {
    console.error("Login error:", error.message);
    res.status(500).json({ error: "Unable to log in right now." });
  }
});


app.post("/api/contact", (req, res) => {
  const { name, email, subject, message } = req.body;

  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanSubject = String(subject || "").trim();
  const cleanMessage = String(message || "").trim();

  if (!cleanName || !cleanEmail || !cleanSubject || !cleanMessage) {
    return res.status(400).json({
      error: "Please complete all fields."
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({
      error: "Please enter a valid email address."
    });
  }

  if (cleanName.length > 100) {
    return res.status(400).json({
      error: "Name is too long."
    });
  }

  if (cleanSubject.length > 200) {
    return res.status(400).json({
      error: "Subject is too long."
    });
  }

  if (cleanMessage.length > 5000) {
    return res.status(400).json({
      error: "Message is too long."
    });
  }

  console.log("Contact request received:", {
    name: cleanName,
    email: cleanEmail,
    subject: cleanSubject,
    message: cleanMessage
  });

  res.json({
    message: "Your message has been received."
  });
});

app.post("/api/logout", (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.get("/api/me", (req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");

  console.log("SESSION:", req.session);

  res.json({
    user: req.session.user || null
  });
});


app.get("/api/host/properties", auth, role("host"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT *
       FROM public.properties
       WHERE host_id = $1
       ORDER BY created_at DESC`,
      [String(req.session.user.id)]
    );

    const hostProperties = result.rows.map(row => ({
      id: row.id,
      hostId: row.host_id,
      hostName: row.host_name,
      propertyName: row.property_name,
      name: row.property_name,
      location: row.location,
      description: row.description,
      price: row.price,
      rooms: row.rooms,
      phone: row.phone,
      whatsapp: row.whatsapp,
      instagram: row.instagram,
      images: row.images,
      image: Array.isArray(row.images) ? row.images[0] : "",
      video: row.video,
      status: row.status,
      rating: row.rating,
      offerEnabled: row.offer_enabled,
      offerTitle: row.offer_title,
      offerValue: row.offer_value,
      offerStartDate: row.offer_start_date,
      offerEndDate: row.offer_end_date,
      previousVersion: row.previous_version,
      editPending: row.edit_pending,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at
    }));

    res.json(hostProperties);
  } catch (error) {
    console.error("Host properties error:", error.message);
    res.status(500).json({
      error: "Unable to load your properties right now."
    });
  }
});


// ----------- BLOG API -----------


app.get("/api/blogs", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, title, summary, content, cover_image,
              category, status, author, created_at, updated_at
       FROM public.blogs
       WHERE status = 'published'
       ORDER BY updated_at DESC`
    );

    const blogs = result.rows.map(row => ({
      id: row.id,
      title: row.title,
      summary: row.summary,
      content: row.content,
      coverImage: row.cover_image,
      category: row.category,
      status: row.status,
      author: row.author,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));

    res.json(blogs);
  } catch (error) {
    console.error("Blog fetch error:", error.message);
    res.status(500).json({
      error: "Unable to load blogs."
    });
  }
});



app.get("/api/blogs/:id", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, title, summary, content, cover_image, images,
       category, status, author, created_at, updated_at
FROM public.blogs
WHERE id = $1 AND status = 'published'
LIMIT 1`,
      [req.params.id]
    );

    const blog = result.rows[0];

    if (!blog) {
      return res.status(404).json({
        error: "Blog post not found."
      });
    }

    res.json({
      ...blog,
      coverImage: blog.cover_image,
      images: [
        ...new Set([
          ...(blog.cover_image ? [blog.cover_image] : []),
          ...(Array.isArray(blog.images) ? blog.images : [])
        ])
      ],
      createdAt: blog.created_at
    });

  } catch (error) {
    console.error("Blog fetch error:", error.message);
    res.status(500).json({
      error: "Unable to load blog."
    });
  }
});

// ---------- PUBLIC PROPERTIES ----------

app.get("/api/properties", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT * FROM public.properties
       WHERE status = 'approved'
       ORDER BY created_at DESC`
    );

    const properties = result.rows.map(row => ({
      id: row.id,
      hostId: row.host_id,
      hostName: row.host_name,
      propertyName: row.property_name,
      name: row.property_name,
      location: row.location,
      description: row.description,
      price: row.price,
      rooms: row.rooms,
      phone: row.phone,
      whatsapp: row.whatsapp,
      instagram: row.instagram,
      images: row.images || [],
      image: row.images?.[0] || "",
      video: row.video || "",
      status: row.status,
      rating: row.rating,
      offerEnabled: row.offer_enabled,
      offerTitle: row.offer_title,
      offerValue: row.offer_value,
      offerStartDate: row.offer_start_date,
      offerEndDate: row.offer_end_date,
      editPending: row.edit_pending,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at
    }));

    res.json(properties);
  } catch (error) {
    console.error("Property listing error:", error.message);
    res.status(500).json({
      error: "Unable to load properties right now."
    });
  }
});



app.get("/api/properties/:id", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT * FROM public.properties
       WHERE id = $1 AND status = 'approved'
       LIMIT 1`,
      [String(req.params.id)]
    );

    const row = result.rows[0];

    if (!row) {
      return res.status(404).json({ error: "Property not found." });
    }

    const property = {
      id: row.id,
      hostId: row.host_id,
      hostName: row.host_name,
      propertyName: row.property_name,
      name: row.property_name,
      location: row.location,
      description: row.description,
      price: row.price,
      rooms: row.rooms,
      phone: row.phone,
      whatsapp: row.whatsapp,
      instagram: row.instagram,
      images: row.images || [],
      image: row.images?.[0] || "",
      video: row.video || "",
      status: row.status,
      rating: row.rating,
      offerEnabled: row.offer_enabled,
      offerTitle: row.offer_title,
      offerValue: row.offer_value,
      offerStartDate: row.offer_start_date,
      offerEndDate: row.offer_end_date,
      editPending: row.edit_pending,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at
    };

    res.json(property);
  } catch (error) {
    console.error("Property lookup error:", error.message);
    res.status(500).json({
      error: "Unable to load property right now."
    });
  }
});


// ---------- HOST ----------




app.post(
  "/api/properties",
  auth,
  role("host"),
  upload.fields([
    { name: "photos", maxCount: 5 },
    { name: "video", maxCount: 1 }
  ]),
  async (req, res) => {
    const uploadedPaths = [];

    try {
      const {
        propertyName,
        location,
        price,
        rooms,
        description,
        phone,
        whatsapp,
        instagram,
        offerEnabled,
        offerTitle,
        offerValue,
        offerStartDate,
        offerEndDate
      } = req.body;

      if (!propertyName || !location || !price || !rooms || !description) {
        return res.status(400).json({
          error: "Please complete all required property fields."
        });
      }

      const photoFiles = req.files?.photos || [];
      const videoFile = req.files?.video?.[0];

      if (photoFiles.some(file => file.size > 2 * 1024 * 1024)) {
        return res.status(400).json({
          error: "Each photo must be 2 MB or smaller. Please upload smaller photos."
        });
      }

      const uploadToStorage = async file => {
        const extension = path.extname(file.originalname).toLowerCase();
        const filename =
          `${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`;
        const storagePath = filename;

        const { error } = await supabase.storage
          .from("property-media")
          .upload(storagePath, file.buffer, {
            contentType: file.mimetype,
            upsert: false
          });

        if (error) {
          throw error;
        }

        uploadedPaths.push(storagePath);

        const { data } = supabase.storage
          .from("property-media")
          .getPublicUrl(storagePath);

        return data.publicUrl;
      };

      const photos = await Promise.all(photoFiles.map(uploadToStorage));
      const video = videoFile ? await uploadToStorage(videoFile) : "";

      const property = {
        id: Date.now().toString(),
        hostId: String(req.session.user.id),
        hostName: req.session.user.name,
        propertyName,
        location,
        price,
        rooms,
        description,
        phone: phone || "",
        whatsapp: whatsapp || phone || "",
        instagram: instagram || "",
        offerEnabled: offerEnabled === "on",
        offerTitle: offerTitle || "",
        offerValue: offerValue || "",
        offerStartDate: offerStartDate || "",
        offerEndDate: offerEndDate || "",
        images: photos,
        video,
        status: "pending",
        createdAt: new Date().toISOString()
      };

      await db.query(
        `INSERT INTO public.properties (
          id, host_id, host_name, property_name, location, description,
          price, rooms, phone, whatsapp, instagram, images, video, status,
          offer_enabled, offer_title, offer_value, offer_start_date,
          offer_end_date, created_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11, $12::jsonb, $13, $14, $15, $16, $17, $18, $19, $20
        )`,
        [
          property.id,
          property.hostId,
          property.hostName,
          property.propertyName,
          property.location,
          property.description,
          Number(property.price),
          Number(property.rooms),
          property.phone,
          property.whatsapp,
          property.instagram,
          JSON.stringify(property.images),
          property.video,
          property.status,
          property.offerEnabled,
          property.offerTitle,
          property.offerValue,
          property.offerStartDate || null,
          property.offerEndDate || null,
          property.createdAt
        ]
      );

      return res.json({ property });
    } catch (error) {
      console.error("Property creation error:", error.message);

      if (uploadedPaths.length) {
        const { error: cleanupError } = await supabase.storage
          .from("property-media")
          .remove(uploadedPaths);

        if (cleanupError) {
          console.error("Property upload cleanup error:", cleanupError.message);
        }
      }

      return res.status(500).json({
        error: "Unable to create property right now."
      });
    }
  }
);






app.put("/api/properties/:id", auth, role("host"), upload.fields([
  { name: "photos", maxCount: 5 },
  { name: "video", maxCount: 1 }
]), async (req, res) => {
  const photos = req.files?.photos || [];
  const videoFile = req.files?.video?.[0];

  const oversizedPhotos = photos.filter(
    file => file.size > 2 * 1024 * 1024
  );

  if (oversizedPhotos.length > 0) {
    const fsPromises = require("node:fs/promises");
    const allFiles = [...photos, ...(videoFile ? [videoFile] : [])];

    await Promise.all(
      allFiles.map(file => fsPromises.unlink(file.path).catch(() => { }))
    );

    return res.status(400).json({
      error: "Each photo must be 2 MB or smaller. Please upload smaller photos."
    });
  }

  try {
    const result = await db.query(
      `SELECT * FROM public.properties
       WHERE id = $1 AND host_id = $2`,
      [String(req.params.id), String(req.session.user.id)]
    );

    const row = result.rows[0];

    if (!row) {
      return res.status(404).json({ error: "Property not found." });
    }

    const property = {
      id: row.id,
      hostId: row.host_id,
      hostName: row.host_name,
      propertyName: row.property_name,
      location: row.location,
      price: row.price,
      rooms: row.rooms,
      description: row.description,
      phone: row.phone,
      whatsapp: row.whatsapp,
      instagram: row.instagram,
      images: row.images || [],
      video: row.video || "",
      offerEnabled: row.offer_enabled,
      offerTitle: row.offer_title,
      offerValue: row.offer_value,
      offerStartDate: row.offer_start_date || "",
      offerEndDate: row.offer_end_date || ""
    };

    const {
      propertyName, location, price, rooms, description,
      phone, whatsapp, instagram, offerEnabled, offerTitle,
      offerValue, offerStartDate, offerEndDate
    } = req.body;

    if (!propertyName || !location || !price || !rooms || !description) {
      return res.status(400).json({
        error: "Please complete all required property fields."
      });
    }

    const previousVersion = {
      propertyName: property.propertyName,
      location: property.location,
      price: property.price,
      rooms: property.rooms,
      description: property.description,
      phone: property.phone,
      whatsapp: property.whatsapp,
      instagram: property.instagram,
      offerEnabled: property.offerEnabled,
      offerTitle: property.offerTitle,
      offerValue: property.offerValue,
      offerStartDate: property.offerStartDate,
      offerEndDate: property.offerEndDate,
      images: property.images,
      video: property.video
    };


    const uploadedPaths = [];

    const uploadToStorage = async file => {
      const extension = path.extname(file.originalname).toLowerCase();
      const filename =
        `${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`;

      const { error } = await supabase.storage
        .from("property-media")
        .upload(filename, file.buffer, {
          contentType: file.mimetype,
          upsert: false
        });

      if (error) throw error;

      uploadedPaths.push(filename);

      const { data } = supabase.storage
        .from("property-media")
        .getPublicUrl(filename);

      return data.publicUrl;
    };

    const newPhotos = await Promise.all(
      (req.files?.photos || []).map(uploadToStorage)
    );

    const newVideo = req.files?.video?.[0]
      ? await uploadToStorage(req.files.video[0])
      : "";

    const images = [...property.images, ...newPhotos];
    const video = newVideo || property.video;

    const updatedAt = new Date().toISOString();

    await db.query(
      `UPDATE public.properties SET
        property_name = $1,
        location = $2,
        price = $3,
        rooms = $4,
        description = $5,
        phone = $6,
        whatsapp = $7,
        instagram = $8,
        offer_enabled = $9,
        offer_title = $10,
        offer_value = $11,
        offer_start_date = $12,
        offer_end_date = $13,
        images = $14::jsonb,
        video = $15,
        previous_version = $16::jsonb,
        edit_pending = TRUE,
        status = 'pending',
        updated_at = $17
       WHERE id = $18 AND host_id = $19`,
      [
        propertyName, location, Number(price), Number(rooms), description,
        phone || "", whatsapp || phone || "", instagram || "",
        offerEnabled === "on", offerTitle || "", offerValue || "",
        offerStartDate || null, offerEndDate || null,
        JSON.stringify(images), video, JSON.stringify(previousVersion),
        updatedAt, String(req.params.id), String(req.session.user.id)
      ]
    );

    res.json({
      message: "Property updated and submitted for approval.",
      property: {
        ...property,
        propertyName, location, price, rooms, description,
        phone: phone || "",
        whatsapp: whatsapp || phone || "",
        instagram: instagram || "",
        offerEnabled: offerEnabled === "on",
        offerTitle: offerTitle || "",
        offerValue: offerValue || "",
        offerStartDate: offerStartDate || "",
        offerEndDate: offerEndDate || "",
        images, video,
        previousVersion,
        editPending: true,
        status: "pending",
        updatedAt
      }
    });
  } catch (error) {
    console.error("Property edit error:", error.message);
    res.status(500).json({
      error: "Unable to update property right now."
    });
  }
});



app.get("/api/host/properties", auth, role("host"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT * FROM public.properties
       WHERE host_id = $1
       ORDER BY created_at DESC`,
      [String(req.session.user.id)]
    );

    const properties = result.rows.map(row => ({
      id: row.id,
      hostId: row.host_id,
      hostName: row.host_name,
      propertyName: row.property_name,
      name: row.property_name,
      location: row.location,
      description: row.description,
      price: row.price,
      rooms: row.rooms,
      phone: row.phone,
      whatsapp: row.whatsapp,
      instagram: row.instagram,
      images: row.images || [],
      image: row.images?.[0] || "",
      video: row.video || "",
      status: row.status,
      rating: row.rating,
      offerEnabled: row.offer_enabled,
      offerTitle: row.offer_title,
      offerValue: row.offer_value,
      offerStartDate: row.offer_start_date,
      offerEndDate: row.offer_end_date,
      previousVersion: row.previous_version,
      editPending: row.edit_pending,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at
    }));

    res.json(properties);
  } catch (error) {
    console.error("Host properties error:", error.message);
    res.status(500).json({
      error: "Unable to load your properties right now."
    });
  }
});



app.get("/api/host/requests", auth, role("host"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT *
       FROM public.requests
       WHERE host_id = $1
       ORDER BY created_at DESC`,
      [String(req.session.user.id)]
    );

    const requests = result.rows.map(r => ({
      id: r.id,
      travelerId: r.traveler_id,
      travelerName: r.traveler_name,
      travelerEmail: r.traveler_email,
      hostId: r.host_id,
      propertyId: r.property_id,
      propertyName: r.property_name,
      type: r.type,
      checkIn: r.check_in,
      checkOut: r.check_out,
      guests: r.guests,
      preferredDate: r.preferred_date,
      preferredTime: r.preferred_time,
      message: r.message,
      status: r.status,
      createdAt: r.created_at
    }));

    res.json(requests);
  } catch (error) {
    console.error("Host requests error:", error.message);
    res.status(500).json({
      error: "Unable to load requests."
    });
  }
});



app.patch("/api/host/requests/:id", auth, role("host"), async (req, res) => {
  try {
    const newStatus = req.body.status;

    if (!["accepted", "declined"].includes(newStatus)) {
      return res.status(400).json({ error: "Invalid status." });
    }

    const result = await db.query(
      `UPDATE public.requests
       SET status = $1
       WHERE id = $2 AND host_id = $3
       RETURNING *`,
      [
        newStatus,
        String(req.params.id),
        String(req.session.user.id)
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Request not found." });
    }

    res.json({ request: result.rows[0] });
  } catch (error) {
    console.error("Host request update error:", error.message);
    res.status(500).json({
      error: "Unable to update the request right now."
    });
  }
});


// ---------- TRAVELER ----------

app.post("/api/requests", auth, role("traveler"), async (req, res) => {
  try {
    const {
      propertyId, type, checkIn, checkOut, guests,
      preferredDate, preferredTime, message
    } = req.body;

    if (!["booking", "tour", "inquiry"].includes(type)) {
      return res.status(400).json({ error: "Invalid request type." });
    }

    const result = await db.query(
      `SELECT id, host_id, property_name, status
       FROM public.properties
       WHERE id = $1`,
      [String(propertyId)]
    );

    const property = result.rows[0];

    if (!property) {
      return res.status(404).json({ error: "Property not found." });
    }

    if (property.status !== "approved") {
      return res.status(400).json({
        error: "This property is not currently available for requests."
      });
    }

    if (!property.host_id) {
      return res.status(400).json({
        error: "This property cannot currently receive requests."
      });
    }

    const request = {
      id: Date.now().toString(),
      travelerId: req.session.user.id,
      travelerName: req.session.user.name,
      travelerEmail: req.session.user.email,
      hostId: property.host_id,
      propertyId: property.id,
      propertyName: property.property_name,
      type,
      checkIn: checkIn || "",
      checkOut: checkOut || "",
      guests: guests || "",
      preferredDate: preferredDate || "",
      preferredTime: preferredTime || "",
      message: message || "",
      status: "pending",
      createdAt: new Date().toISOString()
    };

    await db.query(
      `INSERT INTO public.requests (
        id, traveler_id, traveler_name, traveler_email, host_id,
        property_id, property_name, type, check_in, check_out, guests,
        preferred_date, preferred_time, message, status, created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
        $14, $15, $16
      )`,
      [
        request.id, request.travelerId, request.travelerName,
        request.travelerEmail, request.hostId, request.propertyId,
        request.propertyName, request.type, request.checkIn || null,
        request.checkOut || null, String(request.guests),
        request.preferredDate || null, request.preferredTime,
        request.message, request.status, request.createdAt
      ]
    );

    res.json({ request });
  } catch (error) {
    console.error("Booking request error:", error.message);
    res.status(500).json({
      error: "Unable to submit your request right now."
    });
  }
});



app.get("/api/traveler/requests", auth, role("traveler"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT *
       FROM public.requests
       WHERE traveler_id = $1
       ORDER BY created_at DESC`,
      [String(req.session.user.id)]
    );

    const requests = result.rows.map(r => ({
      id: r.id,
      travelerId: r.traveler_id,
      travelerName: r.traveler_name,
      travelerEmail: r.traveler_email,
      hostId: r.host_id,
      propertyId: r.property_id,
      propertyName: r.property_name,
      type: r.type,
      checkIn: r.check_in,
      checkOut: r.check_out,
      guests: r.guests,
      preferredDate: r.preferred_date,
      preferredTime: r.preferred_time,
      message: r.message,
      status: r.status,
      createdAt: r.created_at
    }));

    res.json(requests);
  } catch (error) {
    console.error("Traveler requests error:", error.message);
    res.status(500).json({
      error: "Unable to load requests."
    });
  }
});


// ---------- ADMIN ----------

app.get("/api/admin/properties", auth, role("admin"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT * FROM public.properties
       ORDER BY created_at DESC`
    );

    const properties = result.rows.map(row => ({
      id: row.id,
      hostId: row.host_id,
      hostName: row.host_name,
      propertyName: row.property_name,
      name: row.property_name,
      location: row.location,
      description: row.description,
      price: row.price,
      rooms: row.rooms,
      phone: row.phone,
      whatsapp: row.whatsapp,
      instagram: row.instagram,
      images: row.images || [],
      image: row.images?.[0] || "",
      video: row.video || "",
      status: row.status,
      rating: row.rating,
      offerEnabled: row.offer_enabled,
      offerTitle: row.offer_title,
      offerValue: row.offer_value,
      offerStartDate: row.offer_start_date,
      offerEndDate: row.offer_end_date,
      previousVersion: row.previous_version,
      editPending: row.edit_pending,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at
    }));

    res.json(properties);
  } catch (error) {
    console.error("Admin properties error:", error.message);
    res.status(500).json({
      error: "Unable to load properties right now."
    });
  }
});

// ----------- BLOG IMAGE UPLOAD -----------

const blogUpload = multer({
  storage: multer.memoryStorage(),

  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowedTypes.includes(file.mimetype)) {
      return cb(
        new Error("Only JPG, PNG and WEBP images are allowed.")
      );
    }

    cb(null, true);
  },

  limits: {
    fileSize: 5 * 1024 * 1024
  }
});


app.post(
  "/api/admin/blogs/upload-image",
  auth,
  role("admin"),
  blogUpload.array("images", 6),
  async (req, res) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({
          error: "No images uploaded."
        });
      }


      const imageUrls = [];

      for (const file of req.files) {
        const extension = path.extname(file.originalname).toLowerCase();
        const filename = `blog-${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`;

        const { error } = await supabase.storage
          .from("blog-images")
          .upload(filename, file.buffer, {
            contentType: file.mimetype,
            upsert: false
          });

        if (error) {
          console.error("Supabase blog upload error:", error.message);
          return res.status(500).json({
            error: "Unable to upload image."
          });
        }

        const { data } = supabase.storage
          .from("blog-images")
          .getPublicUrl(filename);

        imageUrls.push(data.publicUrl);
      }

      return res.json({
        success: true,
        imageUrls
      });

    } catch (error) {
      console.error("Blog image upload error:", error);
      return res.status(500).json({
        error: "Unable to upload image."
      });
    }
  }
);

// ----------- ADMIN BLOG API -----------



app.post("/api/admin/blogs", auth, role("admin"), async (req, res) => {
  try {
    const {
      title,
      summary,
      content,
      coverImage,
      images,
      category,
      status
    } = req.body;

    if (!title || !content) {
      return res.status(400).json({
        error: "Title and content are required."
      });
    }

    const imageList = Array.isArray(images)
      ? [...new Set(images.filter(
        image => typeof image === "string" && image.trim()
      ))]
      : [];

    const finalCoverImage = coverImage || imageList[0] || "";

    if (finalCoverImage && !imageList.includes(finalCoverImage)) {
      imageList.unshift(finalCoverImage);
    }

    const newBlog = {
      id: `blog-${Date.now()}`,
      title,
      summary: summary || "",
      content,
      coverImage: finalCoverImage,
      images: imageList,
      category: category || "Travel",
      status: status || "draft",
      author: "HomeStay Gallery",
      createdAt: new Date().toISOString()
    };

    await db.query(
      `INSERT INTO public.blogs
       (id, title, summary, content, cover_image, images, category, status, author, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
      [
        newBlog.id,
        newBlog.title,
        newBlog.summary,
        newBlog.content,
        newBlog.coverImage,
        JSON.stringify(newBlog.images),
        newBlog.category,
        newBlog.status,
        newBlog.author,
        newBlog.createdAt
      ]
    );

    res.status(201).json(newBlog);
  } catch (error) {
    console.error("Blog creation error:", error.message);
    res.status(500).json({
      error: "Unable to create blog."
    });
  }
});






app.get("/api/admin/blogs", auth, role("admin"), async (req, res) => {
  try {
    const result = await db.query(`
      SELECT id, title, summary, content, cover_image, images,
             category, status, author, created_at, updated_at
      FROM public.blogs
      ORDER BY created_at DESC
    `);

    const blogs = result.rows.map(blog => {
      const images = Array.isArray(blog.images)
        ? blog.images
        : [];

      const allImages = [
        ...new Set([
          ...(blog.cover_image ? [blog.cover_image] : []),
          ...images
        ])
      ];

      return {
        ...blog,
        coverImage: blog.cover_image,
        images: allImages,
        createdAt: blog.created_at,
        updatedAt: blog.updated_at
      };
    });

    res.json(blogs);
  } catch (error) {
    console.error("Admin blog fetch error:", error.message);
    res.status(500).json({
      error: "Unable to load blogs."
    });
  }
});






app.put("/api/admin/blogs/:id", auth, role("admin"), async (req, res) => {
  try {
    const {
      title,
      summary,
      content,
      coverImage,
      images,
      category,
      status,
      author
    } = req.body;

    // Fetch the existing blog and its images.
    const existingResult = await db.query(
      `SELECT cover_image, images
       FROM public.blogs
       WHERE id = $1`,
      [req.params.id]
    );

    if (existingResult.rowCount === 0) {
      return res.status(404).json({
        error: "Blog post not found."
      });
    }

    const existingBlog = existingResult.rows[0];

    const existingImages = Array.isArray(existingBlog.images)
      ? existingBlog.images
      : [];

    // Include the old cover image for compatibility.
    if (
      existingBlog.cover_image &&
      !existingImages.includes(existingBlog.cover_image)
    ) {
      existingImages.unshift(existingBlog.cover_image);
    }

    // Append incoming images without removing existing ones.
    const incomingImages = Array.isArray(images)
      ? images.filter(
        image => typeof image === "string" && image.trim()
      )
      : [];

    const mergedImages = [
      ...new Set([...existingImages, ...incomingImages])
    ];

    const finalCoverImage =
      coverImage || existingBlog.cover_image || mergedImages[0] || "";

    if (finalCoverImage && !mergedImages.includes(finalCoverImage)) {
      mergedImages.unshift(finalCoverImage);
    }

    const result = await db.query(
      `UPDATE public.blogs
       SET title = COALESCE($1, title),
           summary = COALESCE($2, summary),
           content = COALESCE($3, content),
           cover_image = $4,
           images = $5::jsonb,
           category = COALESCE($6, category),
           status = COALESCE($7, status),
           author = COALESCE($8, author),
           updated_at = NOW()
       WHERE id = $9
       RETURNING id, title, summary, content, cover_image, images,
                 category, status, author, created_at, updated_at`,
      [
        title ?? null,
        summary ?? null,
        content ?? null,
        finalCoverImage,
        JSON.stringify(mergedImages),
        category ?? null,
        status ?? null,
        author ?? null,
        req.params.id
      ]
    );

    const blog = result.rows[0];

    res.json({
      ...blog,
      coverImage: blog.cover_image,
      images: Array.isArray(blog.images) ? blog.images : [],
      createdAt: blog.created_at
    });
  } catch (error) {
    console.error("Blog update error:", error.message);
    res.status(500).json({
      error: "Unable to update blog."
    });
  }
});






app.delete(
  "/api/admin/blogs/:id",
  auth,
  role("admin"),
  async (req, res) => {
    try {
      // Read the image URL before deleting the database record.
      const lookup = await db.query(
        `SELECT id, cover_image
         FROM public.blogs
         WHERE id = $1`,
        [req.params.id]
      );

      if (lookup.rowCount === 0) {
        return res.status(404).json({
          error: "Blog post not found."
        });
      }

      const blog = lookup.rows[0];

      // Delete the database record.
      const result = await db.query(
        `DELETE FROM public.blogs
         WHERE id = $1
         RETURNING id`,
        [req.params.id]
      );

      // Extract the object path only if the URL belongs to blog-images.
      const imageUrl = blog.cover_image;
      let storagePath = null;

      if (typeof imageUrl === "string") {
        try {
          const url = new URL(imageUrl);
          const marker = "/storage/v1/object/public/blog-images/";

          if (url.pathname.includes(marker)) {
            storagePath = decodeURIComponent(
              url.pathname.split(marker)[1]
            );
          }
        } catch {
          // Older or invalid image URLs are left untouched.
        }
      }

      if (storagePath) {
        const { error } = await supabase.storage
          .from("blog-images")
          .remove([storagePath]);

        if (error) {
          console.error("Blog image cleanup error:", error.message);

          return res.status(200).json({
            success: true,
            warning: "Blog deleted, but its image could not be removed from Storage."
          });
        }
      }

      return res.json({
        success: true,
        message: "Blog and associated image deleted successfully."
      });
    } catch (error) {
      console.error("Blog deletion error:", error.message);

      return res.status(500).json({
        error: "Unable to delete blog."
      });
    }
  }
);




app.patch("/api/admin/properties/:id", auth, role("admin"), async (req, res) => {
  try {
    const result = await db.query(
      "SELECT * FROM public.properties WHERE id = $1",
      [String(req.params.id)]
    );

    const row = result.rows[0];

    if (!row) {
      return res.status(404).json({ error: "Property not found." });
    }

    const newStatus = req.body.status;

    if (!["approved", "rejected", "pending"].includes(newStatus)) {
      return res.status(400).json({ error: "Invalid status." });
    }

    const reviewedAt = new Date().toISOString();
    const previousVersion = row.previous_version;
    let updated;

    if (
      row.edit_pending === true &&
      newStatus === "rejected" &&
      previousVersion
    ) {
      updated = await db.query(
        `UPDATE public.properties SET
          property_name = $1, location = $2, price = $3, rooms = $4,
          description = $5, phone = $6, whatsapp = $7, instagram = $8,
          images = $9::jsonb, video = $10,
          offer_enabled = $11, offer_title = $12, offer_value = $13,
          offer_start_date = $14, offer_end_date = $15,
          status = 'approved', edit_pending = FALSE,
          previous_version = NULL, reviewed_at = $16
         WHERE id = $17 RETURNING *`,
        [
          previousVersion.propertyName || row.property_name,
          previousVersion.location || row.location,
          Number(previousVersion.price ?? row.price),
          Number(previousVersion.rooms ?? row.rooms),
          previousVersion.description ?? row.description,
          previousVersion.phone ?? row.phone,
          previousVersion.whatsapp ?? row.whatsapp,
          previousVersion.instagram ?? row.instagram,
          JSON.stringify(previousVersion.images ?? row.images ?? []),
          previousVersion.video ?? row.video,
          previousVersion.offerEnabled ?? row.offer_enabled,
          previousVersion.offerTitle ?? row.offer_title,
          previousVersion.offerValue ?? row.offer_value,
          previousVersion.offerStartDate || null,
          previousVersion.offerEndDate || null,
          reviewedAt,
          String(req.params.id)
        ]
      );

      return res.json({
        property: updated.rows[0],
        message: "Changes rejected. Previous approved version restored."
      });
    }

    updated = await db.query(
      `UPDATE public.properties SET
        status = $1,
        edit_pending = CASE
          WHEN $1 = 'approved' AND edit_pending THEN FALSE
          ELSE edit_pending
        END,
        previous_version = CASE
          WHEN $1 = 'approved' AND edit_pending THEN NULL
          ELSE previous_version
        END,
        reviewed_at = $2
       WHERE id = $3
       RETURNING *`,
      [newStatus, reviewedAt, String(req.params.id)]
    );

    res.json({
      property: updated.rows[0],
      message: row.edit_pending && newStatus === "approved"
        ? "Property changes approved successfully."
        : undefined
    });
  } catch (error) {
    console.error("Admin property review error:", error.message);
    res.status(500).json({
      error: "Unable to review property right now."
    });
  }
});




app.delete(
  "/api/admin/properties/:id",
  auth,
  role("admin"),
  async (req, res) => {
    try {
      // Find the property and its media paths.
      const lookup = await db.query(
        `SELECT id, property_name, images, video
         FROM public.properties
         WHERE id = $1`,
        [req.params.id]
      );

      if (lookup.rowCount === 0) {
        return res.status(404).json({
          error: "Property not found."
        });
      }

      const property = lookup.rows[0];

      // Delete the database record first.
      const deleted = await db.query(
        `DELETE FROM public.properties
         WHERE id = $1
         RETURNING id, property_name, location`,
        [req.params.id]
      );

      // Collect only files belonging to the property-media bucket.
      const urls = [
        ...(Array.isArray(property.images) ? property.images : []),
        ...(property.video ? [property.video] : [])
      ];

      const storagePaths = urls
        .map(value => {
          try {
            const url = new URL(value);
            const marker = "/storage/v1/object/public/property-media/";

            if (!url.pathname.includes(marker)) return null;

            return decodeURIComponent(
              url.pathname.split(marker)[1]
            );
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      let cleanupWarning = null;

      if (storagePaths.length > 0) {
        const { error } = await supabase.storage
          .from("property-media")
          .remove([...new Set(storagePaths)]);

        if (error) {
          console.error("Property media cleanup error:", error.message);
          cleanupWarning =
            "Property deleted, but some media files could not be removed.";
        }
      }

      return res.json({
        message: "Property deleted successfully.",
        property: deleted.rows[0],
        ...(cleanupWarning ? { warning: cleanupWarning } : {})
      });
    } catch (error) {
      console.error("Property deletion error:", error.message);
      return res.status(500).json({
        error: "Unable to delete property."
      });
    }
  }
);




app.get("/api/admin/requests", auth, role("admin"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT *
       FROM public.requests
       ORDER BY created_at DESC`
    );

    const requests = result.rows.map(r => ({
      id: r.id,
      travelerId: r.traveler_id,
      travelerName: r.traveler_name,
      travelerEmail: r.traveler_email,
      hostId: r.host_id,
      propertyId: r.property_id,
      propertyName: r.property_name,
      type: r.type,
      checkIn: r.check_in,
      checkOut: r.check_out,
      guests: r.guests,
      preferredDate: r.preferred_date,
      preferredTime: r.preferred_time,
      message: r.message,
      status: r.status,
      createdAt: r.created_at
    }));

    res.json(requests);
  } catch (error) {
    console.error("Admin requests error:", error.message);
    res.status(500).json({
      error: "Unable to load requests."
    });
  }
});


app.listen(PORT, () => {
  console.log(`HSG running at http://localhost:${PORT}`);
  console.log("Admin: admin@hsg.com / ChangeMe123!");
});
