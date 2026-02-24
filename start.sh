#!/bin/bash
cd "$(dirname "$0")"
pip3 install -r requirements.txt 2>/dev/null
echo ""
echo "  ✨ AI Wardrobe — Smart Outfit Stylist"
echo "  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
if [ -z "$GEMINI_API_KEY" ]; then
    echo "  ⚠️  GEMINI_API_KEY not set!"
    echo "  Run: export GEMINI_API_KEY=your_key_here"
    echo "  Get one free at: https://makersuite.google.com/app/apikey"
    echo ""
fi
echo "  🚀 Starting on http://localhost:5050"
echo ""
python3 app.py
