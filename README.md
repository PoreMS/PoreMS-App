# PoreMS App

Web interface for generating silica pore models with PoreMS.

---

## Running locally (development)

**1. Create and activate a virtual environment**

```bash
python3 -m venv venv
source venv/bin/activate        # macOS / Linux
venv\Scripts\activate           # Windows
```

**2. Install dependencies**

```bash
pip install -r requirements.txt
```

> `porems` is installed directly from the `optimization` branch on GitHub, so `git` must be available and you need internet access on first install.

**3. Start the development server**

```bash
uvicorn main:app --reload
```

> The entry point is `main.py` in the project root. Use exactly `main:app` — not `app:app` or `app.main:app`.

The app is then available at [http://localhost:8000](http://localhost:8000).

`--reload` watches for file changes and restarts automatically — no need to restart manually while editing `main.py`.

---

## Running with Docker

```bash
docker compose up --build
```

The app is available at [http://localhost:8000](http://localhost:8000). Generated pore files are stored in `./temp/` on the host via a volume mount.

---

## Project layout

```
main.py             FastAPI application and API endpoints
requirements.txt    Python dependencies
Dockerfile
docker-compose.yml
templates/
  index.html        Single-page wizard UI
static/
  app.js            Three.js molecule editor + frontend logic
temp/               Generated pore files (gitignored)
```
