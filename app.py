import os, json, uuid, sqlite3, base64
from datetime import datetime
from flask import Flask, request, jsonify, send_from_directory, render_template
from werkzeug.utils import secure_filename

app = Flask(__name__)
app.config['UPLOAD_FOLDER'] = os.path.join(os.path.dirname(__file__), 'uploads')
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024
DB_PATH = os.path.join(os.path.dirname(__file__), 'wardrobe.db')

os.makedirs(app.config['UPLOAD_FOLDER'], exist_ok=True)

# ── Database ─────────────────────────────────────────────
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    db = get_db()
    db.executescript('''
        CREATE TABLE IF NOT EXISTS wardrobe_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT DEFAULT 'default',
            image_path TEXT,
            item_type TEXT,
            primary_color TEXT,
            secondary_color TEXT,
            color_tone TEXT,
            style_category TEXT,
            season TEXT,
            fabric_feel TEXT,
            fit TEXT,
            occasion TEXT,
            visual_mood TEXT,
            description TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS outfits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT DEFAULT 'default',
            prompt TEXT,
            topwear_id INTEGER,
            bottomwear_id INTEGER,
            footwear_id INTEGER,
            outerwear_id INTEGER,
            accessory_id INTEGER,
            ai_explanation TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    ''')
    db.commit()
    db.close()

init_db()

# ── Gemini AI ────────────────────────────────────────────
def get_gemini_model():
    api_key = os.environ.get('GEMINI_API_KEY', '')
    if not api_key:
        return None
    import google.generativeai as genai
    genai.configure(api_key=api_key)
    return genai.GenerativeModel('gemini-2.5-flash')

def parse_ai_json(text):
    text = text.strip()
    if text.startswith('```'):
        text = text.split('\n', 1)[-1]
        text = text.rsplit('```', 1)[0]
    try:
        return json.loads(text)
    except:
        import re
        m = re.search(r'\{.*\}', text, re.DOTALL)
        if m:
            try: return json.loads(m.group())
            except: pass
    return {}

def analyze_image(image_path):
    model = get_gemini_model()
    if not model:
        return {"item_type":"unknown","primary_color":"unknown","secondary_color":"none",
                "color_tone":"neutral","style_category":"casual","season":"all-season",
                "fabric_feel":"soft","fit":"regular","occasion":"daily",
                "visual_mood":"minimal","description":"AI analysis unavailable. Set GEMINI_API_KEY."}
    with open(image_path, 'rb') as f:
        img_data = base64.b64encode(f.read()).decode()
    ext = image_path.rsplit('.', 1)[-1].lower()
    mime = 'image/jpeg' if ext in ('jpg','jpeg') else f'image/{ext}'
    resp = model.generate_content([
        "Analyze this clothing/accessory item image. Return ONLY a valid JSON object with these exact fields:\n"
        "item_type (one of: shirt, tshirt, polo, jeans, trousers, chinos, shorts, jacket, blazer, hoodie, sweater, kurta, sherwani, saree, dress, skirt, shoes, sneakers, boots, sandals, watch, belt, sunglasses, bag, tie, scarf, cap, other),\n"
        "primary_color (e.g. navy blue, black, white, red),\n"
        "secondary_color (or 'none'),\n"
        "color_tone (warm/cool/neutral),\n"
        "style_category (casual/semi-formal/formal/party/streetwear/ethnic/sporty/loungewear),\n"
        "season (summer/winter/all-season/monsoon),\n"
        "fabric_feel (soft/rugged/premium/breathable/heavy/silky/knit/denim),\n"
        "fit (slim/regular/oversized/tailored),\n"
        "occasion (daily/office/party/wedding/date/outdoor/festival/gym),\n"
        "visual_mood (elegant/sporty/bold/minimal/classy/edgy/traditional/relaxed),\n"
        "description (2-3 sentence vivid description).\n"
        "Return ONLY the JSON object, no markdown formatting.",
        {"mime_type": mime, "data": img_data}
    ])
    return parse_ai_json(resp.text)

def recommend_outfit(prompt, items):
    model = get_gemini_model()
    if not model:
        return {"explanation": "AI unavailable. Set GEMINI_API_KEY.", "topwear_id": None, "bottomwear_id": None, "footwear_id": None, "outerwear_id": None, "accessory_id": None}
    summary = json.dumps([{
        'id': i['id'], 'item_type': i['item_type'], 'primary_color': i['primary_color'],
        'secondary_color': i['secondary_color'], 'style_category': i['style_category'],
        'season': i['season'], 'occasion': i['occasion'], 'visual_mood': i['visual_mood'],
        'color_tone': i['color_tone'], 'description': i['description']
    } for i in items])
    resp = model.generate_content(
        f"You are an expert personal fashion stylist. The user asks: '{prompt}'\n\n"
        f"Their wardrobe contains these items:\n{summary}\n\n"
        f"Select the BEST outfit combination from ONLY these items for the user's request. "
        f"Consider color harmony, occasion appropriateness, season, and style coherence.\n"
        f"Return ONLY a JSON object with:\n"
        f"topwear_id (int ID or null), bottomwear_id (int ID or null), "
        f"footwear_id (int ID or null), outerwear_id (int ID or null), "
        f"accessory_id (int ID or null),\n"
        f"explanation (4-5 sentences: why this combo works, color analysis, style tips).\n"
        f"Use actual item IDs from the wardrobe list. Return ONLY JSON."
    )
    return parse_ai_json(resp.text)

# ── Routes ───────────────────────────────────────────────
@app.route('/')
def index():
    return render_template('index.html')

@app.route('/uploads/<path:filename>')
def uploaded_file(filename):
    return send_from_directory(app.config['UPLOAD_FOLDER'], filename)

@app.route('/api/wardrobe', methods=['GET'])
def get_wardrobe():
    db = get_db()
    items = db.execute('SELECT * FROM wardrobe_items ORDER BY created_at DESC').fetchall()
    db.close()
    return jsonify([dict(i) for i in items])

@app.route('/api/upload', methods=['POST'])
def upload_item():
    if 'image' not in request.files:
        return jsonify({'error': 'No image provided'}), 400
    file = request.files['image']
    if file.filename == '':
        return jsonify({'error': 'No file selected'}), 400
    ext = file.filename.rsplit('.', 1)[-1].lower() if '.' in file.filename else 'jpg'
    filename = f"{uuid.uuid4().hex}.{ext}"
    filepath = os.path.join(app.config['UPLOAD_FOLDER'], filename)
    file.save(filepath)
    # AI analysis
    try:
        ai = analyze_image(filepath)
    except Exception as e:
        ai = {"item_type":"unknown","primary_color":"unknown","secondary_color":"none",
              "color_tone":"neutral","style_category":"casual","season":"all-season",
              "fabric_feel":"soft","fit":"regular","occasion":"daily",
              "visual_mood":"minimal","description":f"Analysis error: {str(e)}"}
    db = get_db()
    cur = db.execute('''INSERT INTO wardrobe_items 
        (image_path,item_type,primary_color,secondary_color,color_tone,style_category,
         season,fabric_feel,fit,occasion,visual_mood,description)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)''',
        (filename, ai.get('item_type','unknown'), ai.get('primary_color','unknown'),
         ai.get('secondary_color','none'), ai.get('color_tone','neutral'),
         ai.get('style_category','casual'), ai.get('season','all-season'),
         ai.get('fabric_feel','soft'), ai.get('fit','regular'),
         ai.get('occasion','daily'), ai.get('visual_mood','minimal'),
         ai.get('description','')))
    db.commit()
    item = db.execute('SELECT * FROM wardrobe_items WHERE id=?', (cur.lastrowid,)).fetchone()
    db.close()
    return jsonify(dict(item))

@app.route('/api/wardrobe/<int:item_id>', methods=['DELETE'])
def delete_item(item_id):
    db = get_db()
    item = db.execute('SELECT image_path FROM wardrobe_items WHERE id=?', (item_id,)).fetchone()
    if item:
        try: os.remove(os.path.join(app.config['UPLOAD_FOLDER'], item['image_path']))
        except: pass
        db.execute('DELETE FROM wardrobe_items WHERE id=?', (item_id,))
        db.commit()
    db.close()
    return jsonify({'ok': True})

@app.route('/api/recommend', methods=['POST'])
def recommend():
    data = request.json or {}
    prompt = data.get('prompt', '')
    if not prompt:
        return jsonify({'error': 'No prompt provided'}), 400
    db = get_db()
    items = [dict(i) for i in db.execute('SELECT * FROM wardrobe_items').fetchall()]
    db.close()
    if not items:
        return jsonify({'error': 'Your wardrobe is empty! Upload some clothes first.'}), 400
    try:
        result = recommend_outfit(prompt, items)
    except Exception as e:
        return jsonify({'error': f'AI error: {str(e)}'}), 500
    # Save outfit
    db = get_db()
    db.execute('''INSERT INTO outfits (prompt,topwear_id,bottomwear_id,footwear_id,outerwear_id,accessory_id,ai_explanation)
        VALUES (?,?,?,?,?,?,?)''',
        (prompt, result.get('topwear_id'), result.get('bottomwear_id'),
         result.get('footwear_id'), result.get('outerwear_id'),
         result.get('accessory_id'), result.get('explanation','')))
    db.commit()
    db.close()
    # Attach item details
    item_map = {i['id']: i for i in items}
    for key in ['topwear_id','bottomwear_id','footwear_id','outerwear_id','accessory_id']:
        iid = result.get(key)
        if iid and iid in item_map:
            result[key.replace('_id','_item')] = item_map[iid]
    return jsonify(result)

@app.route('/api/outfits', methods=['GET'])
def get_outfits():
    db = get_db()
    outfits = [dict(o) for o in db.execute('SELECT * FROM outfits ORDER BY created_at DESC').fetchall()]
    items = {i['id']: dict(i) for i in db.execute('SELECT * FROM wardrobe_items').fetchall()}
    db.close()
    for o in outfits:
        for key in ['topwear_id','bottomwear_id','footwear_id','outerwear_id','accessory_id']:
            iid = o.get(key)
            if iid and iid in items:
                o[key.replace('_id','_item')] = items[iid]
    return jsonify(outfits)

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5050, debug=True)
