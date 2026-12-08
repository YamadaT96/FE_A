// クイズ進行用の状態変数
let currentQuestions = [];
let currentIndex = 0;
let score = 0;
let wrongQuestionsCache = [];

// 5秒タイマー用の設定
let timerInterval = null;
const TIMER_SECONDS = 5;

// 初期表示時にダッシュボードを読み込む
window.onload = function () {
    loadDashboard();
};

// 5秒カウントダウンタイマーを開始
function startTimer() {
    clearInterval(timerInterval);
    let timeLeft = TIMER_SECONDS;
    const timerEl = document.getElementById('timer-display');
    timerEl.classList.remove('hidden');
    timerEl.className = 'timer-normal';
    timerEl.textContent = `TIME: ${timeLeft}`;

    timerInterval = setInterval(() => {
        timeLeft--;
        if (timeLeft > 0) {
            timerEl.textContent = `TIME: ${timeLeft}`;
        } else {
            clearInterval(timerInterval);
            timerEl.className = 'timer-warning';
            timerEl.textContent = 'TIME UP';
        }
    }, 1000);
}

// カテゴリ一覧とダッシュボードの集計を取得して描画
function loadDashboard() {
    fetch('/api/categories')
        .then(response => response.json())
        .then(data => {
            const list = document.getElementById('category-list');
            list.innerHTML = '';

            const cats = data.categories;
            const reviewIds = data.review_ids || [];
            let allData = null;

            // 長期記憶用の復習グループ（30問ごとに分割して表示）
            if (reviewIds.length > 0) {
                let reviewHtml = `<div class="section-heading section-heading-review">復習グループ（手動リセットまで残る長期記憶）</div>`;
                for (let i = 0; i < reviewIds.length; i += 30) {
                    const chunk = reviewIds.slice(i, i + 30);
                    const groupLabel = `復習 ${Math.floor(i / 30) + 1}`;
                    reviewHtml += `
                        <label class="cat-label cat-label-review">
                            <input type="checkbox" class="cat-chk review-chk" value="${groupLabel}" data-ids="${chunk.join(',')}" onchange="updateMasterCheckbox()">
                            <div class="cat-info">
                                <span class="cat-name cat-name-review">${groupLabel}</span>
                                <span class="cat-stats">全 ${chunk.length} 問（上限30）</span>
                            </div>
                        </label>
                    `;
                }
                list.insertAdjacentHTML('beforeend', reviewHtml);
            }

            // 通常カテゴリの一覧
            let catHtml = `<div class="section-heading">カテゴリ一覧</div>`;
            cats.forEach(item => {
                if (item.category === 'すべて') {
                    allData = item;
                    return;
                }
                const pct = item.total > 0 ? Math.round((item.correct / item.total) * 100) : 0;
                catHtml += `
                    <label class="cat-label">
                        <input type="checkbox" class="cat-chk" value="${item.category}" checked onchange="updateMasterCheckbox()">
                        <div class="cat-info">
                            <span class="cat-name">${item.category}</span>
                            <span class="cat-stats">正解 ${item.correct}/${item.total}</span>
                        </div>
                        <div class="cat-bar"><div class="cat-bar-fill" style="width: ${pct}%"></div></div>
                    </label>
                `;
            });
            list.insertAdjacentHTML('beforeend', catHtml);

            // 上部ダッシュボードの数値を反映
            if (allData) {
                const rate = allData.total > 0 ? Math.round((allData.correct / allData.total) * 100) : 0;
                document.getElementById('dash-rate').textContent = `${rate}%`;
                document.getElementById('dash-wrong').textContent = `${reviewIds.length}問`;
                document.getElementById('dash-progress').textContent = `${allData.correct} / ${allData.total}`;
            }

            updateMasterCheckbox();
        });
}

// 全選択チェックボックスの状態を同期
function updateMasterCheckbox() {
    const allChks = document.querySelectorAll('.cat-chk');
    if (allChks.length === 0) return;
    const allChecked = Array.from(allChks).every(chk => chk.checked);
    document.getElementById('chk-all').checked = allChecked;
}

// すべての項目を一括オン・オフ
function toggleAllCategories(source) {
    document.querySelectorAll('.cat-chk').forEach(chk => {
        chk.checked = source.checked;
    });
}

// 選択したカテゴリの学習記録をリセット
function resetSelected() {
    const chks = document.querySelectorAll('.cat-chk:checked');
    if (chks.length === 0) {
        alert('リセットしたい項目にチェックを入れてください。');
        return;
    }
    if (!confirm('チェックした項目の学習記録（復習リストや正解数）をリセットしますか？\n※問題自体は消えません。')) {
        return;
    }

    const categories = [];
    let questionIds = [];

    chks.forEach(chk => {
        if (chk.classList.contains('review-chk')) {
            questionIds = questionIds.concat(chk.dataset.ids.split(','));
        } else {
            categories.push(chk.value);
        }
    });

    fetch('/api/reset_history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categories: categories, question_ids: questionIds })
    }).then(() => {
        alert('リセットが完了しました。');
        loadDashboard();
    });
}

// 指定した条件で問題を取得してクイズを開始
function startQuiz(mode) {
    const chks = document.querySelectorAll('.cat-chk:checked');
    if (chks.length === 0) {
        alert('出題するカテゴリを1つ以上選択してください。');
        return;
    }

    const categoryParam = [];
    let qIdsParam = [];

    chks.forEach(chk => {
        if (chk.classList.contains('review-chk')) {
            qIdsParam = qIdsParam.concat(chk.dataset.ids.split(','));
        } else {
            categoryParam.push(chk.value);
        }
    });

    const limit = document.getElementById('q-limit').value;

    document.getElementById('top-screen').classList.add('hidden');
    document.getElementById('quiz-screen').classList.remove('hidden');
    document.getElementById('options-area').innerHTML = '<div class="loading-text">読み込み中...</div>';

    let url = `/api/questions?mode=${mode}&limit=${limit}`;
    if (categoryParam.length > 0) url += `&category=${encodeURIComponent(categoryParam.join(','))}`;
    if (qIdsParam.length > 0) url += `&question_ids=${qIdsParam.join(',')}`;

    fetch(url)
        .then(response => response.json())
        .then(data => {
            if (data.length === 0) {
                alert('選択した条件に該当する問題がありません。');
                returnToTop();
                return;
            }
            currentQuestions = data;
            currentIndex = 0;
            score = 0;
            wrongQuestionsCache = [];
            showQuestion();
        });
}

// トップ画面へ戻る
function returnToTop() {
    clearInterval(timerInterval);
    document.getElementById('quiz-screen').classList.add('hidden');
    document.getElementById('end-screen').classList.add('hidden');
    document.getElementById('top-screen').classList.remove('hidden');
    loadDashboard();
}

// 終了画面から「間違えた問題だけ」をすぐ復習
function startReview() {
    currentQuestions = [...wrongQuestionsCache];
    currentIndex = 0;
    score = 0;
    wrongQuestionsCache = [];

    document.getElementById('end-screen').classList.add('hidden');
    document.getElementById('quiz-screen').classList.remove('hidden');
    showQuestion();
}

// 現在の問題と選択肢を画面に描画
function showQuestion() {
    window.scrollTo(0, 0);
    const q = currentQuestions[currentIndex];

    const scoreElement = document.getElementById('realtime-score');
    scoreElement.classList.remove('hidden');
    if (currentIndex === 0) {
        scoreElement.textContent = `第1問（全${currentQuestions.length}問）`;
    } else {
        const currentRate = Math.round((score / currentIndex) * 100);
        scoreElement.textContent = `正答率: ${currentRate}% (${score}/${currentIndex}) 全${currentQuestions.length}問`;
    }

    document.getElementById('q-text').innerHTML =
        `<span class="q-category-tag">[${q.category}]</span><br>【${q.q_number}】<br>${q.question_text}`;

    // 3色チェックと復習除外チェックの初期状態を反映
    document.getElementById('chk-red').checked = (q.check_red === 1);
    document.getElementById('chk-green').checked = (q.check_green === 1);
    document.getElementById('chk-blue').checked = (q.check_blue === 1);
    document.getElementById('chk-remove-review').checked = false;

    document.getElementById('result-area').style.display = 'none';
    document.getElementById('next-btn').style.display = 'none';

    // 正解とダミー選択肢を合わせてシャッフル
    let rawOptions = [q.answer];
    if (q.dummy_options) {
        rawOptions = rawOptions.concat(q.dummy_options);
    }

    const cleanOptions = [];
    rawOptions.forEach(opt => {
        if (!opt) return;
        const cleanText = opt.replace(/^>\s*/, '').trim();
        if (cleanText !== '') cleanOptions.push(cleanText);
    });
    cleanOptions.sort(() => Math.random() - 0.5);

    const optionsArea = document.getElementById('options-area');
    optionsArea.innerHTML = '';
    const correctAnswerText = q.answer.replace(/^>\s*/, '').trim();

    cleanOptions.forEach(optText => {
        const btn = document.createElement('button');
        btn.className = 'option-btn';
        btn.innerHTML = optText;
        btn.onclick = () => selectAnswer(optText === correctAnswerText, btn);
        optionsArea.appendChild(btn);
    });

    startTimer();
}

// 選択肢をクリックしたときの正誤判定・DB記録・解説表示
function selectAnswer(isCorrect, btnElement) {
    clearInterval(timerInterval);
    const q = currentQuestions[currentIndex];

    fetch('/api/record_answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: q.id, is_correct: isCorrect })
    });

    if (isCorrect) {
        score++;
    } else {
        wrongQuestionsCache.push(q);
    }

    const answeredSoFar = currentIndex + 1;
    const currentRate = Math.round((score / answeredSoFar) * 100);
    document.getElementById('realtime-score').textContent =
        `正答率: ${currentRate}% (${score}/${answeredSoFar}) 全${currentQuestions.length}問`;

    document.querySelectorAll('.option-btn').forEach(btn => {
        btn.disabled = true;
    });

    const resultArea = document.getElementById('result-area');
    const title = document.getElementById('result-title');
    const expl = document.getElementById('explanation-text');

    resultArea.style.display = 'block';
    document.getElementById('next-btn').style.display = 'inline-block';

    if (isCorrect) {
        resultArea.className = 'correct-bg';
        title.className = 'result-title-correct';
        title.textContent = '正解';
        expl.innerHTML = q.detail;
    } else {
        resultArea.className = 'wrong-bg';
        title.className = 'result-title-wrong';
        title.textContent = '不正解';
        expl.innerHTML = `正解は <b>${q.answer}</b> です。<br><br>${q.detail}`;
        btnElement.classList.add('option-wrong');
    }

    // 解説が表示された直後にスムーズスクロール（友人フィードバック反映）
    setTimeout(() => {
        resultArea.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
}

// 3色チェックの状態をDBへ保存
function toggleCheck(color) {
    const q = currentQuestions[currentIndex];
    const isChecked = document.getElementById(`chk-${color}`).checked;

    fetch('/api/toggle_check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: q.id, color: color, state: isChecked })
    });
}

// 次の問題へ進む（復習除外チェックがあればリセットAPIを呼ぶ）
function nextQuestion() {
    const q = currentQuestions[currentIndex];
    const removeChk = document.getElementById('chk-remove-review');

    if (removeChk && removeChk.checked) {
        fetch('/api/reset_history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ categories: [], question_ids: [q.id] })
        });
        wrongQuestionsCache = wrongQuestionsCache.filter(wrongQ => wrongQ.id !== q.id);
    }

    currentIndex++;
    if (currentIndex < currentQuestions.length) {
        showQuestion();
    } else {
        showResult();
    }
}

// 終了画面を表示
function showResult() {
    document.getElementById('quiz-screen').classList.add('hidden');
    document.getElementById('end-screen').classList.remove('hidden');

    const percentage = Math.round((score / currentQuestions.length) * 100);
    document.getElementById('result-summary').innerHTML =
        `${currentQuestions.length}問中 <b>${score}</b>問正解<br>正答率: ${percentage}%`;

    const retryBtn = document.getElementById('retry-wrong-btn');
    if (wrongQuestionsCache.length > 0) {
        retryBtn.classList.remove('hidden');
        retryBtn.textContent = `間違えた問題（${wrongQuestionsCache.length}問）をすぐ復習`;
    } else {
        retryBtn.classList.add('hidden');
    }
}