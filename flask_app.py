import os
from flask import Flask, jsonify, request, render_template
import sqlite3
import json

app = Flask(__name__)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, 'quiz.db')

# 【新機能】既存のDBに「長期復習フラグ(needs_review)」の枠を自動追加する
def init_db():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    try:
        cursor.execute("ALTER TABLE learning_history ADD COLUMN needs_review INTEGER DEFAULT 0")
        conn.commit()
    except:
        pass
    cursor.close()
    conn.close()

init_db()

def get_db_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/categories', methods=['GET'])
def get_categories():
    conn = get_db_connection()
    cursor = conn.cursor()
    
    cursor.execute("""
        SELECT 
            q.category, 
            COUNT(q.id) as total,
            SUM(CASE WHEN h.id IS NOT NULL THEN 1 ELSE 0 END) as answered,
            SUM(CASE WHEN h.last_result = 1 THEN 1 ELSE 0 END) as correct,
            SUM(CASE WHEN h.last_result = 0 THEN 1 ELSE 0 END) as wrong
        FROM questions q
        LEFT JOIN learning_history h ON q.id = h.question_id
        WHERE q.category != '' 
        GROUP BY q.category
    """)
    categories = [dict(row) for row in cursor.fetchall()]
    
    total_all = sum(row['total'] for row in categories)
    answered_all = sum(row['answered'] for row in categories)
    correct_all = sum(row['correct'] for row in categories)
    wrong_all = sum(row['wrong'] for row in categories)
    
    categories.insert(0, {
        'category': 'すべて', 
        'total': total_all,
        'answered': answered_all,
        'correct': correct_all,
        'wrong': wrong_all
    })

    # 【新機能】長期復習対象の問題IDをすべて取得
    cursor.execute("""
        SELECT q.id 
        FROM questions q 
        JOIN learning_history h ON q.id = h.question_id 
        WHERE h.needs_review = 1 
        ORDER BY q.id
    """)
    review_ids = [row['id'] for row in cursor.fetchall()]
    
    cursor.close()
    conn.close()
    return jsonify({
        'categories': categories,
        'review_ids': review_ids
    })

@app.route('/api/questions', methods=['GET'])
def get_questions():
    categories_str = request.args.get('category')
    question_ids_str = request.args.get('question_ids')
    mode = request.args.get('mode', 'random')
    limit = request.args.get('limit', 30, type=int)
    
    conn = get_db_connection()
    cursor = conn.cursor()

    base_query = """
        SELECT q.*, 
               IFNULL(h.correct_count, 0) as correct_count,
               IFNULL(h.wrong_count, 0) as wrong_count,
               h.last_result,
               IFNULL(h.check_red, 0) as check_red,
               IFNULL(h.check_green, 0) as check_green,
               IFNULL(h.check_blue, 0) as check_blue
        FROM questions q
        LEFT JOIN learning_history h ON q.id = h.question_id
    """
    
    conditions = []
    params = []

    or_conds = []
    if categories_str and categories_str != 'すべて':
        cat_list = [c for c in categories_str.split(',') if c]
        if cat_list:
            placeholders = ','.join(['?'] * len(cat_list))
            or_conds.append(f"q.category IN ({placeholders})")
            params.extend(cat_list)
            
    if question_ids_str:
        id_list = [int(x) for x in question_ids_str.split(',') if x.isdigit()]
        if id_list:
            placeholders = ','.join(['?'] * len(id_list))
            or_conds.append(f"q.id IN ({placeholders})")
            params.extend(id_list)
            
    if or_conds:
        conditions.append("(" + " OR ".join(or_conds) + ")")

    if mode == 'unmastered':
        conditions.append("(h.correct_count IS NULL OR h.correct_count = 0)")
    elif mode == 'review':
        conditions.append("h.last_result = 0")
    elif mode == 'check_red':
        conditions.append("h.check_red = 1")
    elif mode == 'check_green':
        conditions.append("h.check_green = 1")
    elif mode == 'check_blue':
        conditions.append("h.check_blue = 1")

    if conditions:
        base_query += " WHERE " + " AND ".join(conditions)

    base_query += " ORDER BY RANDOM() LIMIT ?"
    params.append(limit)
    
    cursor.execute(base_query, tuple(params))
    questions = [dict(row) for row in cursor.fetchall()]
    
    for q in questions:
        if q['dummy_options']:
            q['dummy_options'] = json.loads(q['dummy_options'])
            
    cursor.close()
    conn.close()
    return jsonify(questions)

@app.route('/api/record_answer', methods=['POST'])
def record_answer():
    data = request.json
    question_id = data.get('question_id')
    is_correct = data.get('is_correct')
    if not question_id: return jsonify({'status': 'error'}), 400
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, correct_count, wrong_count, consecutive_correct, needs_review FROM learning_history WHERE question_id = ?", (question_id,))
    record = cursor.fetchone()
    if record:
        history_id = record['id']
        correct_count = record['correct_count'] or 0
        wrong_count = record['wrong_count'] or 0
        consecutive = record['consecutive_correct'] or 0
        needs_review = record['needs_review'] or 0
        
        if is_correct:
            correct_count += 1
            consecutive += 1
            last_result = 1
        else:
            wrong_count += 1
            consecutive = 0
            last_result = 0
            needs_review = 1 # 【新機能】間違えたら手動リセットするまで消えない長期復習フラグをON
            
        cursor.execute("""
            UPDATE learning_history 
            SET correct_count = ?, wrong_count = ?, consecutive_correct = ?, last_result = ?, last_answered_at = datetime('now'), needs_review = ?
            WHERE id = ?
        """, (correct_count, wrong_count, consecutive, last_result, needs_review, history_id))
    else:
        correct_count = 1 if is_correct else 0
        wrong_count = 0 if is_correct else 1
        consecutive = 1 if is_correct else 0
        last_result = 1 if is_correct else 0
        needs_review = 0 if is_correct else 1
        
        cursor.execute("""
            INSERT INTO learning_history (question_id, correct_count, wrong_count, consecutive_correct, last_result, last_answered_at, needs_review) 
            VALUES (?, ?, ?, ?, ?, datetime('now'), ?)
        """, (question_id, correct_count, wrong_count, consecutive, last_result, needs_review))
    conn.commit()
    cursor.close()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/toggle_check', methods=['POST'])
def toggle_check():
    data = request.json
    question_id = data.get('question_id')
    color = data.get('color') 
    state = data.get('state') 
    if not question_id or color not in ['red', 'green', 'blue']: return jsonify({'status': 'error'}), 400
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM learning_history WHERE question_id = ?", (question_id,))
    record = cursor.fetchone()
    col_name = f"check_{color}"
    state_val = 1 if state else 0
    if record:
        cursor.execute(f"UPDATE learning_history SET {col_name} = ? WHERE question_id = ?", (state_val, question_id))
    else:
        cursor.execute(f"INSERT INTO learning_history (question_id, {col_name}) VALUES (?, ?)", (question_id, state_val))
    conn.commit()
    cursor.close()
    conn.close()
    return jsonify({'status': 'success'})

# 【新機能】リセットAPI
@app.route('/api/reset_history', methods=['POST'])
def reset_history():
    data = request.json
    target_categories = data.get('categories', [])
    target_ids = data.get('question_ids', [])

    conn = get_db_connection()
    cursor = conn.cursor()
    
    if target_ids:
        placeholders = ','.join(['?'] * len(target_ids))
        cursor.execute(f"UPDATE learning_history SET needs_review = 0 WHERE question_id IN ({placeholders})", target_ids)
    
    if target_categories:
        if 'すべて' in target_categories:
            cursor.execute("DELETE FROM learning_history")
        else:
            placeholders = ','.join(['?'] * len(target_categories))
            cursor.execute(f"""
                DELETE FROM learning_history 
                WHERE question_id IN (
                    SELECT id FROM questions WHERE category IN ({placeholders})
                )
            """, target_categories)
            
    conn.commit()
    cursor.close()
    conn.close()
    return jsonify({'status': 'success'})

if __name__ == '__main__':
    app.run(debug=True, port=5000)