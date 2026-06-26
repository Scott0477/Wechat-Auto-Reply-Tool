(function () {
    "use strict";

    console.log("[直播回复助手] content.js 版本：1.7.6 助手与平台行为过滤版", window.location.href);

    const IS_TOP_FRAME = window.self === window.top;

    const COMMENT_SELECTOR = ".live-message-item-container";
    const COMMENT_CONTENT_SELECTOR = ".message-content";

    const INPUT_SELECTOR =
        "textarea, input[type='text'], [contenteditable='true']";

    let ENABLE_FILL_INPUT = true;
    let ENABLE_AUTO_SEND = false;
    let SHOW_PANEL = true;

    let IS_LISTENING = false;
    let SCAN_TIMER = null;
    let OBSERVER = null;
    let SCAN_DEBOUNCE_TIMER = null;
    let PANEL_DRAGGING = false;
    let PANEL_DRAG_OFFSET_X = 0;
    let PANEL_DRAG_OFFSET_Y = 0;

    let AUTO_SENDING = false;

    const handledComments = new Set();
    const autoSendQueue = [];
    const autoSentKeys = new Set();
    const nodeLastTextMap = new WeakMap();

    const MAX_CARDS = 8;

    const AUTO_SEND_CONFIG = {
        globalCooldownMs: 3500,
        maxQueueLength: 20,
        onlyLowRisk: true
    };

    const IGNORE_AUTHOR_KEYWORDS = [
        "助手",
        "场控",
        "客服",
        "管理员"
    ];

    const IGNORE_AUTHOR_NAMES = [
        "禾宁",
        "Zopz",
        "Snufkiiin"
    ];

    const FAQ = [
        {
            intent: "课程咨询",
            keywords: [
                "录播吗",
                "视频课吗",
                "有直播吗",
                "直播",
                "录播",
                "课程"
            ],
            reply: "89=8节直播课+99节视频课+108套实验操作体系+3本书",
            risk: "low"
        },
        {
            intent: "高中阶段",
            keywords: [
                "高一",
                "高二",
                "高三",
                "高中",
                "升高中",
                "明年高中"
            ],
            reply: "高中不适用家长！",
            risk: "low"
        },
        {
            intent: "地址",
            keywords: [
                "填地址",
                "填写地址",
                "没有地址",
                "在哪填地址"
            ],
            reply: "不需要填写地址家长！填写手机号，接收短信，有助教联系您！",
            risk: "low"
        },
        {
            intent: "小升初",
            keywords: [
                "小升初",
                "开学初一",
                "6升7",
                "六升七",
                "在读6年级",
                "6"
            ],
            reply: "您拍6升7家长！",
            risk: "low"
        },
        {
            intent: "七升八",
            keywords: [
                "七升八",
                "7升8",
                "开学八年级",
                "开学初二",
                "在读7年级",
                "7"
            ],
            reply: "您拍7升8家长！",
            risk: "low"
        },
        {
            intent: "购买备注",
            keywords: [
                "已拍",
                "拍了",
                "买了",
                "下单了",
                "已购"
            ],
            reply: "好的家长！已备注！",
            risk: "low"
        },
        {
            intent: "售后退款",
            keywords: [
                "退款",
                "退货",
                "售后",
                "坏了",
                "不满意",
                "换货",
                "质量问题",
                "退换",
                "可以退吗",
                "能退吗",
                "怎么退",
                "怎么换",
                "收到坏的",
                "有问题怎么办",
                "不合适能退吗",
                "七天无理由"
            ],
            reply: "亲，售后问题建议您通过订单页面联系店铺客服处理，我们会按照平台规则协助解决～",
            risk: "medium"
        }
    ];

    const SENSITIVE_WORDS = [
        "投诉",
        "举报",
        "骗子",
        "骗钱",
        "假货",
        "赔偿",
        "报警",
        "维权",
        "过敏",
        "医院",
        "治病",
        "治疗",
        "虚假宣传",
        "欺诈",
        "全网最低",
        "100%",
        "绝对",
        "保证"
    ];

    if (!IS_TOP_FRAME) {
        initFrameScanner();
        return;
    }

    async function loadSettings() {
        try {
            const settings = await chrome.storage.sync.get({
                showPanel: true,
                enableFill: true,
                enableAutoSend: false
            });

            SHOW_PANEL = settings.showPanel;
            ENABLE_FILL_INPUT = settings.enableFill;
            ENABLE_AUTO_SEND = settings.enableAutoSend;
        } catch (error) {
            console.warn("[直播回复助手] 读取设置失败，使用默认设置", error);
        }
    }

    chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
        if (!message || !message.type) {
            sendResponse({ ok: false });
            return true;
        }

        if (message.type === "UPDATE_SETTINGS") {
            const payload = message.payload || {};

            if (typeof payload.showPanel === "boolean") {
                SHOW_PANEL = payload.showPanel;
                setPanelVisible(SHOW_PANEL);
            }

            if (typeof payload.enableFill === "boolean") {
                ENABLE_FILL_INPUT = payload.enableFill;
            }

            if (typeof payload.enableAutoSend === "boolean") {
                ENABLE_AUTO_SEND = payload.enableAutoSend;
                console.log("[直播回复助手] 自动发送开关：", ENABLE_AUTO_SEND);
            }

            sendResponse({ ok: true });
            return true;
        }

        if (message.type === "TOGGLE_PANEL") {
            const panel = document.querySelector("#live-reply-assistant-panel");

            if (panel) {
                const hidden = panel.style.display === "none";
                setPanelVisible(hidden);
            } else {
                createPanel();
                setPanelVisible(true);
            }

            sendResponse({ ok: true });
            return true;
        }

        if (message.type === "CLEAR_CARDS") {
            clearCards();
            sendResponse({ ok: true });
            return true;
        }

        if (message.type === "PING") {
            sendResponse({
                ok: true,
                page: window.location.href,
                listening: IS_LISTENING,
                autoSend: ENABLE_AUTO_SEND
            });
            return true;
        }

        sendResponse({ ok: false });
        return true;
    });

    window.addEventListener("message", function (event) {
        const data = event.data || {};

        if (!data || data.source !== "LIVE_REPLY_ASSISTANT_IFRAME") {
            return;
        }

        if (data.type === "COMMENT_FOUND") {
            handleIncomingComment(data.comment, null, null);
        }

        if (data.type === "FRAME_STATUS") {
            console.log("[直播回复助手] iframe 状态：", data);
        }
    });

    function createPanel() {
        if (document.querySelector("#live-reply-assistant-panel")) {
            return;
        }

        const panel = document.createElement("div");
        panel.id = "live-reply-assistant-panel";

        panel.innerHTML = [
            '<div id="live-reply-assistant-header">',
            '<div class="live-reply-header-left">',
            '<span class="assistant-title">直播智能助手</span>',
            '<span id="live-reply-assistant-status">未监听</span>',
            "</div>",
            '<button id="live-reply-assistant-close" title="隐藏">×</button>',
            "</div>",
            '<div id="live-reply-assistant-toolbar">',
            '<button id="live-reply-start">开始监听</button>',
            '<button id="live-reply-stop">停止监听</button>',
            '<button id="live-reply-scan-now">手动扫描</button>',
            '<button id="live-reply-clear">清空</button>',
            "</div>",
            '<div id="live-reply-assistant-body"></div>'
        ].join("");

        document.body.appendChild(panel);

        restorePanelPosition();
        showEmptyMessage();

        const closeBtn = document.querySelector("#live-reply-assistant-close");
        const startBtn = document.querySelector("#live-reply-start");
        const stopBtn = document.querySelector("#live-reply-stop");
        const scanBtn = document.querySelector("#live-reply-scan-now");
        const clearBtn = document.querySelector("#live-reply-clear");

        const header = document.querySelector("#live-reply-assistant-header");

        if (header) {
            header.addEventListener("mousedown", startPanelDrag);
        }

        if (closeBtn) {
            closeBtn.addEventListener("click", function () {
                setPanelVisible(false);
            });
        }

        if (startBtn) {
            startBtn.addEventListener("click", function () {
                startListening();
            });
        }

        if (stopBtn) {
            stopBtn.addEventListener("click", function () {
                stopListening();
            });
        }

        if (scanBtn) {
            scanBtn.addEventListener("click", function () {
                broadcastToFrames("SCAN_ONCE");
                scanTopFrameCommentsOnce();
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener("click", function () {
                clearCards();
            });
        }
    }

    function clearCards() {
        const body = document.querySelector("#live-reply-assistant-body");

        if (body) {
            body.innerHTML = "";
            showEmptyMessage();
        }
    }

    function showEmptyMessage() {
        const body = document.querySelector("#live-reply-assistant-body");

        if (!body) {
            return;
        }

        if (body.children.length > 0) {
            return;
        }

        const empty = document.createElement("div");
        empty.className = "live-reply-empty";
        empty.innerHTML =
            "助手已启动，但当前未监听。<br />进入直播管理/公屏页面后，点击“开始监听”。";

        body.appendChild(empty);
    }

    function setPanelVisible(visible) {
        const panel = document.querySelector("#live-reply-assistant-panel");

        if (!panel) {
            return;
        }

        panel.style.display = visible ? "flex" : "none";

        // 可拖动悬浮框不再挤压页面
        document.documentElement.classList.remove("live-reply-side-open");
        document.body.classList.remove("live-reply-side-open");

        if (visible) {
            restorePanelPosition();
        }
    }

    function startPanelDrag(event) {
        const panel = document.querySelector("#live-reply-assistant-panel");

        if (!panel) {
            return;
        }

        // 点关闭按钮时不要触发拖动
        if (event.target && event.target.closest("#live-reply-assistant-close")) {
            return;
        }

        PANEL_DRAGGING = true;

        const rect = panel.getBoundingClientRect();

        PANEL_DRAG_OFFSET_X = event.clientX - rect.left;
        PANEL_DRAG_OFFSET_Y = event.clientY - rect.top;

        panel.classList.add("live-reply-dragging");

        document.addEventListener("mousemove", movePanelDrag);
        document.addEventListener("mouseup", stopPanelDrag);

        event.preventDefault();
    }

    function movePanelDrag(event) {
        if (!PANEL_DRAGGING) {
            return;
        }

        const panel = document.querySelector("#live-reply-assistant-panel");

        if (!panel) {
            return;
        }

        const panelWidth = panel.offsetWidth;
        const panelHeight = panel.offsetHeight;

        let left = event.clientX - PANEL_DRAG_OFFSET_X;
        let top = event.clientY - PANEL_DRAG_OFFSET_Y;

        const minLeft = 0;
        const minTop = 0;
        const maxLeft = window.innerWidth - panelWidth;
        const maxTop = window.innerHeight - panelHeight;

        left = Math.max(minLeft, Math.min(left, maxLeft));
        top = Math.max(minTop, Math.min(top, maxTop));

        panel.style.setProperty("left", left + "px", "important");
        panel.style.setProperty("top", top + "px", "important");
        panel.style.setProperty("right", "auto", "important");
        panel.style.setProperty("bottom", "auto", "important");
    }

    async function stopPanelDrag() {
        if (!PANEL_DRAGGING) {
            return;
        }

        PANEL_DRAGGING = false;

        const panel = document.querySelector("#live-reply-assistant-panel");

        if (panel) {
            panel.classList.remove("live-reply-dragging");

            const rect = panel.getBoundingClientRect();

            try {
                await chrome.storage.sync.set({
                    panelLeft: Math.round(rect.left),
                    panelTop: Math.round(rect.top)
                });
            } catch (error) {
                console.warn("[直播回复助手] 保存面板位置失败", error);
            }
        }

        document.removeEventListener("mousemove", movePanelDrag);
        document.removeEventListener("mouseup", stopPanelDrag);
    }

    async function restorePanelPosition() {
        const panel = document.querySelector("#live-reply-assistant-panel");

        if (!panel) {
            return;
        }

        try {
            const settings = await chrome.storage.sync.get({
                panelLeft: null,
                panelTop: null
            });

            if (
                typeof settings.panelLeft === "number" &&
                typeof settings.panelTop === "number"
            ) {
                const left = Math.max(
                    0,
                    Math.min(settings.panelLeft, window.innerWidth - panel.offsetWidth)
                );

                const top = Math.max(
                    0,
                    Math.min(settings.panelTop, window.innerHeight - panel.offsetHeight)
                );

                panel.style.setProperty("left", left + "px", "important");
                panel.style.setProperty("top", top + "px", "important");
                panel.style.setProperty("right", "auto", "important");
                panel.style.setProperty("bottom", "auto", "important");
            }
        } catch (error) {
            console.warn("[直播回复助手] 恢复面板位置失败", error);
        }
    }

    function startListening() {
        if (IS_LISTENING) {
            updateStatus("监听中");
            return;
        }

        IS_LISTENING = true;
        updateStatus("监听中");

        broadcastToFrames("START_LISTENING");

        if (!OBSERVER) {
            OBSERVER = new MutationObserver(function () {
                if (!IS_LISTENING) {
                    return;
                }

                scheduleScan();
            });

            OBSERVER.observe(document.body, {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true
            });
        }

        observeWujieRoots();

        if (!SCAN_TIMER) {
            SCAN_TIMER = setInterval(function () {
                if (IS_LISTENING) {
                    broadcastToFrames("SCAN_ONCE");
                    scanTopFrameCommentsOnce();
                }
            }, 1500);
        }

        broadcastToFrames("SCAN_ONCE");
        scanTopFrameCommentsOnce();

        console.log("[直播回复助手] 已开始监听，包括 wujie shadowRoot");
    }

    function stopListening() {
        IS_LISTENING = false;
        updateStatus("已暂停");

        broadcastToFrames("STOP_LISTENING");

        if (OBSERVER) {
            OBSERVER.disconnect();
            OBSERVER = null;
        }

        disconnectWujieRoots();

        if (SCAN_TIMER) {
            clearInterval(SCAN_TIMER);
            SCAN_TIMER = null;
        }

        if (SCAN_DEBOUNCE_TIMER) {
            clearTimeout(SCAN_DEBOUNCE_TIMER);
            SCAN_DEBOUNCE_TIMER = null;
        }

        console.log("[直播回复助手] 已停止监听");
    }

    function observeWujieRoots() {
        const roots = getScanRoots();

        roots.forEach(function (root) {
            if (!root || root.__LIVE_REPLY_OBSERVED__) {
                return;
            }

            try {
                const target = root.body || root;

                const observer = new MutationObserver(function () {
                    if (!IS_LISTENING) {
                        return;
                    }

                    scheduleScan();
                });

                observer.observe(target, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                    attributes: true
                });

                root.__LIVE_REPLY_OBSERVED__ = true;
                root.__LIVE_REPLY_OBSERVER__ = observer;

                console.log("[直播回复助手] 已监听 root:", root);
            } catch (error) {
                console.warn("[直播回复助手] 监听 root 失败", error);
            }
        });
    }

    function disconnectWujieRoots() {
        const roots = getScanRoots();

        roots.forEach(function (root) {
            if (!root || !root.__LIVE_REPLY_OBSERVER__) {
                return;
            }

            try {
                root.__LIVE_REPLY_OBSERVER__.disconnect();
            } catch (error) {
                console.warn("[直播回复助手] 断开 root 监听失败", error);
            }

            root.__LIVE_REPLY_OBSERVED__ = false;
            root.__LIVE_REPLY_OBSERVER__ = null;
        });
    }

    function scheduleScan() {
        if (SCAN_DEBOUNCE_TIMER) {
            return;
        }

        SCAN_DEBOUNCE_TIMER = setTimeout(function () {
            SCAN_DEBOUNCE_TIMER = null;

            if (IS_LISTENING) {
                broadcastToFrames("SCAN_ONCE");
                scanTopFrameCommentsOnce();
            }
        }, 500);
    }

    function broadcastToFrames(type) {
        const frames = Array.from(document.querySelectorAll("iframe"));

        frames.forEach(function (iframe) {
            try {
                if (iframe.contentWindow) {
                    iframe.contentWindow.postMessage(
                        {
                            source: "LIVE_REPLY_ASSISTANT_TOP",
                            type: type
                        },
                        "*"
                    );
                }
            } catch (error) {
                console.warn("[直播回复助手] 向 iframe 发送消息失败", error);
            }
        });
    }

    function getScanRoots() {
        const roots = [];

        Array.from(document.querySelectorAll("wujie-app")).forEach(function (app) {
            if (!app.shadowRoot) {
                return;
            }

            const html = app.shadowRoot.querySelector("html");

            if (html) {
                roots.push(html);
            } else {
                roots.push(app.shadowRoot);
            }
        });

        if (roots.length === 0) {
            roots.push(document);
        }

        return roots;
    }

    function scanTopFrameCommentsOnce() {
        const roots = getScanRoots();
        let found = 0;

        roots.forEach(function (root) {
            if (!root || !root.querySelectorAll) {
                return;
            }

            const nodes = Array.from(root.querySelectorAll(COMMENT_SELECTOR));

            nodes.forEach(function (node) {
                const ok = handleIncomingCommentNode(node);

                if (ok) {
                    found++;
                }
            });
        });

        if (found === 0) {
            console.log("[直播回复助手] 本轮没有新的可处理评论");
        } else {
            console.log("[直播回复助手] 本轮处理新评论数量：", found);
        }
    }

    function handleIncomingCommentNode(node) {
        const comment = extractCommentFromNode(node);

        if (!comment) {
            return false;
        }

        const fullText = cleanCommentText(node.innerText || node.textContent || "");

        if (!fullText) {
            return false;
        }

        const lastText = nodeLastTextMap.get(node);

        if (lastText === fullText) {
            return false;
        }

        nodeLastTextMap.set(node, fullText);

        const key = hashText(fullText);

        if (handledComments.has(key)) {
            return false;
        }

        handledComments.add(key);

        handleIncomingComment(comment, key, node);

        return true;
    }

    function isSystemMessageNode(node) {
        const fullText = cleanCommentText(node.innerText || node.textContent || "");

        if (!fullText) {
            return true;
        }

        if (isAssistantMessageNode(node)) {
            return true;
        }

        if (isPlatformActivityText(fullText)) {
            return true;
        }

        if (/^通知/.test(fullText)) {
            return true;
        }

        if (/^主题/.test(fullText)) {
            return true;
        }

        if (fullText.includes("欢迎来到直播间") && fullText.includes("禁止未成年人打赏")) {
            return true;
        }

        if (fullText.includes("直播间内禁止") && fullText.includes("发现违规行为请及时投诉")) {
            return true;
        }

        if (fullText.includes("直播间内禁止") && fullText.includes("理性消费")) {
            return true;
        }

        return false;
    }

    function isAssistantMessageNode(node) {
        const fullText = cleanCommentText(node.innerText || node.textContent || "");

        if (!fullText) {
            return false;
        }

        const normalizedFullText = normalizeText(fullText);

        if (IGNORE_AUTHOR_KEYWORDS.some(function (keyword) {
            const normalizedKeyword = normalizeText(keyword);
            return (
                fullText.startsWith(keyword) ||
                fullText.includes(keyword + " ") ||
                normalizedFullText.startsWith(normalizedKeyword)
            );
        })) {
            return true;
        }

        if (IGNORE_AUTHOR_NAMES.some(function (name) {
            const normalizedName = normalizeText(name);
            return (
                fullText.includes(name + ":") ||
                fullText.includes(name + "：") ||
                normalizedFullText.includes(normalizedName)
            );
        })) {
            return true;
        }

        const labels = Array.from(node.querySelectorAll("span, div"))
            .map(function (el) {
                return cleanCommentText(el.innerText || el.textContent || "");
            })
            .filter(Boolean);

        const hasAssistantLabel = labels.some(function (text) {
            return IGNORE_AUTHOR_KEYWORDS.includes(text);
        });

        if (hasAssistantLabel) {
            return true;
        }

        return false;
    }

    function isPlatformActivityText(text) {
        const t = cleanCommentText(text);

        if (!t) {
            return true;
        }

        const normalized = normalizeText(t);

        const activityPatterns = [
            /点赞了直播/,
            /点赞.*直播/,
            /关注了主播/,
            /关注了你/,
            /进入直播间/,
            /来了$/,
            /分享了直播/,
            /分享直播间/,
            /送出了/,
            /赠送了/,
            /购买了/,
            /下单了/,
            /拍下了/,
            /加入了粉丝团/,
            /成为了粉丝/,
            /正在去购买/,
            /领取了优惠券/,
            /开通了/
        ];

        if (activityPatterns.some(function (pattern) {
            return pattern.test(t);
        })) {
            return true;
        }

        const normalizedActivityKeywords = [
            "点赞了直播",
            "赞了直播",
            "关注了主播",
            "进入直播间",
            "分享了直播",
            "送出了",
            "赠送了",
            "购买了",
            "下单了",
            "拍下了",
            "领取了优惠券",
            "加入了粉丝团"
        ];

        return normalizedActivityKeywords.some(function (keyword) {
            return normalized.includes(normalizeText(keyword));
        });
    }

    function handleIncomingComment(comment, sourceKey, sourceNode) {
        const text = cleanCommentText(comment);

        if (!text) {
            return;
        }

        if (isPlatformActivityText(text)) {
            return;
        }

        if (isOurAutoReplyText(text)) {
            return;
        }

        const result = classifyComment(text);

        if (result) {
            const willAutoSend = shouldAutoSend(result);

            addReplyCard(result, {
                compact: willAutoSend,
                autoSend: willAutoSend
            });

            if (willAutoSend) {
                enqueueAutoSend(text, result, sourceKey, sourceNode);
            }
        }

        updateStatus("监听中");

        if (handledComments.size > 300) {
            handledComments.clear();
        }
    }

    function extractCommentFromNode(node) {
        if (isSystemMessageNode(node)) {
            return "";
        }

        const fullText = cleanCommentText(node.innerText || node.textContent || "");

        let contentNode = null;

        if (node.matches && node.matches(COMMENT_CONTENT_SELECTOR)) {
            contentNode = node;
        } else if (node.querySelector) {
            contentNode = node.querySelector(COMMENT_CONTENT_SELECTOR);
        }

        let text = contentNode
            ? cleanCommentText(contentNode.innerText || contentNode.textContent || "")
            : fullText;

        if (!text) {
            return "";
        }

        if (/欢迎来到直播间|禁止未成年人|发现违规行为请及时投诉|理性消费/.test(text)) {
            return "";
        }

        if (isPlatformActivityText(text)) {
            return "";
        }

        const colonMatch = text.match(/[:：](.+)$/);
        if (colonMatch && colonMatch[1]) {
            text = cleanCommentText(colonMatch[1]);
        }

        if (isPlatformActivityText(text)) {
            return "";
        }

        if (isOurAutoReplyText(text)) {
            return "";
        }

        return text;
    }

    function classifyComment(comment) {
        const rawText = cleanCommentText(comment);
        const normalizedText = normalizeText(comment);

        if (!normalizedText || normalizedText.length < 2) {
            return null;
        }

        for (let i = 0; i < SENSITIVE_WORDS.length; i++) {
            const word = SENSITIVE_WORDS[i];
            const normalizedWord = normalizeText(word);

            if (
                rawText.includes(word) ||
                normalizedText.includes(normalizedWord)
            ) {
                return {
                    comment: comment,
                    intent: "敏感/高风险问题",
                    reply: "",
                    risk: "high",
                    warning: "命中敏感词，建议人工处理，不要自动回复。"
                };
            }
        }

        for (let i = 0; i < FAQ.length; i++) {
            const item = FAQ[i];

            for (let j = 0; j < item.keywords.length; j++) {
                const keyword = item.keywords[j];
                const normalizedKeyword = normalizeText(keyword);

                if (
                    rawText.includes(keyword) ||
                    normalizedText.includes(normalizedKeyword)
                ) {
                    return {
                        comment: comment,
                        intent: item.intent,
                        reply: item.reply,
                        risk: item.risk,
                        warning: item.risk === "low" ? "" : "该类问题建议人工确认后再回复。"
                    };
                }
            }
        }

        return null;
    }

    function shouldAutoSend(result) {
        console.log("[直播回复助手] 判断是否自动发送：", {
            ENABLE_AUTO_SEND: ENABLE_AUTO_SEND,
            ENABLE_FILL_INPUT: ENABLE_FILL_INPUT,
            result: result
        });

        if (!ENABLE_AUTO_SEND) {
            return false;
        }

        if (!ENABLE_FILL_INPUT) {
            return false;
        }

        if (!result || !result.reply) {
            return false;
        }

        if (result.risk === "high") {
            return false;
        }

        if (AUTO_SEND_CONFIG.onlyLowRisk && result.risk !== "low") {
            return false;
        }

        return true;
    }

    function enqueueAutoSend(commentText, result, sourceKey, sourceNode) {
        const key = hashText(String(sourceKey || commentText) + ":" + result.reply);

        if (autoSentKeys.has(key)) {
            return;
        }

        autoSentKeys.add(key);

        if (autoSendQueue.length >= AUTO_SEND_CONFIG.maxQueueLength) {
            autoSendQueue.shift();
        }

        autoSendQueue.push({
            comment: commentText,
            reply: result.reply,
            intent: result.intent,
            risk: result.risk,
            key: key,
            node: sourceNode || null,
            createdAt: Date.now()
        });

        processAutoSendQueue();
    }

    async function processAutoSendQueue() {
        if (AUTO_SENDING) {
            return;
        }

        if (autoSendQueue.length === 0) {
            return;
        }

        AUTO_SENDING = true;

        try {
            const task = autoSendQueue.shift();

            console.log("[直播回复助手] 准备自动点评论回复：", task);

            await sleep(500);

            const ok = await autoReplyByCommentMenu(task.node, task.reply);

            if (ok) {
                console.log("[直播回复助手] 自动点评论回复已完成：", task.reply);
            } else {
                console.warn("[直播回复助手] 自动点评论回复失败，降级为普通输入框发送：", task.reply);
                await autoFillAndSend(task.reply);
            }

            await sleep(AUTO_SEND_CONFIG.globalCooldownMs);
        } catch (error) {
            console.error("[直播回复助手] 自动发送异常：", error);
        } finally {
            AUTO_SENDING = false;

            if (autoSendQueue.length > 0) {
                processAutoSendQueue();
            }
        }
    }

    async function autoReplyByCommentMenu(commentNode, replyText) {
        if (!commentNode) {
            console.warn("[直播回复助手] 没有评论节点，无法点评论菜单回复");
            return false;
        }

        if (!commentNode.isConnected) {
            console.warn("[直播回复助手] 评论节点已被虚拟列表回收");
            return false;
        }

        if (!isVisible(commentNode)) {
            console.warn("[直播回复助手] 评论节点不可见");
            return false;
        }

        console.log("[直播回复助手] 准备点击对应评论：", {
            commentNode: commentNode,
            text: cleanCommentText(commentNode.innerText || commentNode.textContent || "")
        });

        const clickTarget = findCommentClickTarget(commentNode);

        if (!clickTarget) {
            console.warn("[直播回复助手] 未找到评论点击目标");
            return false;
        }

        humanClick(clickTarget);

        await sleep(800);

        const replyButton = findCommentActionButton("回复", commentNode);

        console.log("[直播回复助手] 找到评论菜单回复按钮：", replyButton);

        if (!replyButton) {
            console.warn("[直播回复助手] 没找到评论菜单里的“回复”按钮");
            debugCommentActionButtons();
            return false;
        }

        humanClick(replyButton);

        await sleep(500);

        return autoFillAndSend(replyText);
    }

    function findCommentClickTarget(commentNode) {
        if (!commentNode) {
            return null;
        }

        const contentNode = commentNode.querySelector(COMMENT_CONTENT_SELECTOR);

        if (contentNode && isVisible(contentNode)) {
            return contentNode;
        }

        const candidates = Array.from(
            commentNode.querySelectorAll("span, div, a")
        ).filter(function (el) {
            if (!isVisible(el)) {
                return false;
            }

            const text = cleanCommentText(el.innerText || el.textContent || "");

            if (!text) {
                return false;
            }

            if (/通知|主题|欢迎来到直播间|禁止未成年人/.test(text)) {
                return false;
            }

            return true;
        });

        if (candidates.length > 0) {
            candidates.sort(function (a, b) {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();

                return rb.left - ra.left;
            });

            return candidates[0];
        }

        return commentNode;
    }

    function findCommentActionButton(text, commentNode) {
        const roots = getScanRoots();

        for (const root of roots) {
            if (!root || !root.querySelectorAll) {
                continue;
            }

            const popovers = Array.from(root.querySelectorAll(".action-popover__content"))
                .filter(isVisible);

            if (popovers.length > 0) {
                const latestPopover = popovers[popovers.length - 1];

                const items = Array.from(
                    latestPopover.querySelectorAll(".action-popover__action-item")
                ).filter(isVisible);

                const exact = items.find(function (el) {
                    const t = cleanActionText(el.innerText || el.textContent || "");
                    return t === text || t.includes(text);
                });

                if (exact) {
                    return exact;
                }

                if (text === "回复" && items.length >= 2) {
                    return items[1];
                }
            }
        }

        return null;
    }

    async function autoFillAndSend(reply) {
        console.log("[直播回复助手] autoFillAndSend Enter 策略开始：", reply);

        const input = findReplyInput();

        console.log("[直播回复助手] 找到输入框：", {
            input: input,
            placeholder: input?.getAttribute?.("placeholder"),
            className: input ? String(input.className || "") : "",
            rect: input?.getBoundingClientRect?.()
        });

        if (!input) {
            console.warn("[直播回复助手] 自动发送失败：没有找到输入框");
            debugInputsAndSendButtons();
            return false;
        }

        const inputOk = setInputValue(input, reply);

        await sleep(500);

        const currentValue = cleanCommentText(input.value || input.innerText || input.textContent || "");

        console.log("[直播回复助手] 填入结果：", {
            inputOk: inputOk,
            currentValue: currentValue
        });

        if (!inputOk || !currentValue.includes(reply.slice(0, 6))) {
            console.warn("[直播回复助手] 自动发送失败：填入后输入框内容不匹配");
            return false;
        }

        await sleep(300);

        console.log("[直播回复助手] 准备使用 Enter 发送");
        return pressEnterToSend(input);
    }

    function addReplyCard(data, options) {
        const opts = options || {};
        const body = document.querySelector("#live-reply-assistant-body");

        if (!body) {
            return;
        }

        const empty = body.querySelector(".live-reply-empty");

        if (empty) {
            empty.remove();
        }

        const card = document.createElement("div");
        card.className = "live-reply-card risk-" + (data.risk || "low");

        if (opts.compact) {
            card.className += " live-reply-card-compact";
            card.innerHTML = [
                '<div class="live-reply-compact-line">',
                '<span class="live-reply-auto-badge">自动</span>',
                '<span class="live-reply-intent">',
                escapeHtml(data.intent || "已识别"),
                "</span>",
                '<span class="live-reply-compact-comment">',
                escapeHtml(data.comment),
                "</span>",
                "</div>"
            ].join("");

            body.prepend(card);
            trimCards(body);
            return;
        }

        const replyText = data.reply || "建议人工处理";
        const warningHtml = data.warning
            ? '<div class="live-reply-warning">' + escapeHtml(data.warning) + "</div>"
            : "";

        card.innerHTML = [
            '<div class="live-reply-question">',
            '<span class="label">公屏</span>',
            "<span>",
            escapeHtml(data.comment),
            "</span>",
            "</div>",
            '<div class="live-reply-meta">',
            '<span class="live-reply-intent">',
            escapeHtml(data.intent || "未识别"),
            "</span>",
            '<span class="live-reply-risk">',
            escapeHtml(data.risk || "unknown"),
            "</span>",
            "</div>",
            '<div class="live-reply-answer">',
            escapeHtml(replyText),
            "</div>",
            warningHtml,
            '<div class="live-reply-actions">',
            '<button class="live-reply-btn live-reply-copy">复制话术</button>',
            '<button class="live-reply-btn live-reply-fill">填入输入框</button>',
            '<button class="live-reply-btn live-reply-ignore">忽略</button>',
            "</div>"
        ].join("");

        const copyBtn = card.querySelector(".live-reply-copy");
        const fillBtn = card.querySelector(".live-reply-fill");
        const ignoreBtn = card.querySelector(".live-reply-ignore");

        if (copyBtn) {
            copyBtn.addEventListener("click", async function () {
                if (!data.reply) {
                    return;
                }

                try {
                    await navigator.clipboard.writeText(data.reply);
                    copyBtn.innerText = "已复制";

                    setTimeout(function () {
                        copyBtn.innerText = "复制话术";
                    }, 1200);
                } catch (error) {
                    alert("复制失败，请检查浏览器权限。");
                }
            });
        }

        if (fillBtn) {
            fillBtn.addEventListener("click", function () {
                if (!data.reply) {
                    return;
                }

                if (!ENABLE_FILL_INPUT) {
                    alert("当前未开启填入输入框功能，请在插件弹窗中打开。");
                    return;
                }

                fillReplyToInput(data.reply);
            });
        }

        if (ignoreBtn) {
            ignoreBtn.addEventListener("click", function () {
                card.remove();
                showEmptyMessage();
            });
        }

        body.prepend(card);
        trimCards(body);
    }

    function trimCards(body) {
        while (body.children.length > MAX_CARDS) {
            body.removeChild(body.lastChild);
        }
    }

    function fillReplyToInput(reply) {
        const input = findReplyInput();

        if (!input) {
            alert("没有找到回复输入框，请检查 INPUT_SELECTOR，或确认当前页面是否在直播公屏页。");
            return;
        }

        const ok = setInputValue(input, reply);

        if (!ok) {
            alert("找到输入框，但类型不支持，请调整 INPUT_SELECTOR。");
        }
    }

    function findReplyInput() {
        const roots = getScanRoots();

        for (const root of roots) {
            if (!root || !root.querySelectorAll) {
                continue;
            }

            const inputs = Array.from(root.querySelectorAll(INPUT_SELECTOR))
                .filter(function (el) {
                    if (!isVisible(el)) {
                        return false;
                    }

                    if (el.closest && el.closest("#live-reply-assistant-panel")) {
                        return false;
                    }

                    return true;
                });

            const anchorInput = inputs.find(function (el) {
                const placeholder = el.getAttribute("placeholder") || "";
                return placeholder.includes("主播发言");
            });

            if (anchorInput) {
                return anchorInput;
            }

            const chatInput = inputs.find(function (el) {
                const placeholder = el.getAttribute("placeholder") || "";
                return placeholder.includes("聊一聊");
            });

            if (chatInput) {
                return chatInput;
            }

            const textarea = inputs.find(function (el) {
                return el.tagName === "TEXTAREA";
            });

            if (textarea) {
                return textarea;
            }
        }

        return null;
    }

    function setInputValue(input, text) {
        input.focus();

        try {
            input.click();
        } catch (error) {
            // ignore
        }

        if (input.tagName === "TEXTAREA") {
            const setter = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                "value"
            )?.set;

            if (setter) {
                setter.call(input, "");
                input.dispatchEvent(new InputEvent("input", {
                    bubbles: true,
                    cancelable: true,
                    inputType: "deleteContentBackward",
                    data: null
                }));

                setter.call(input, text);
            } else {
                input.value = text;
            }

            input.dispatchEvent(new InputEvent("beforeinput", {
                bubbles: true,
                cancelable: true,
                inputType: "insertText",
                data: text
            }));

            input.dispatchEvent(new InputEvent("input", {
                bubbles: true,
                cancelable: true,
                inputType: "insertText",
                data: text
            }));

            input.dispatchEvent(new Event("change", { bubbles: true }));

            input.focus();

            return true;
        }

        if (input.tagName === "INPUT") {
            const setter = Object.getOwnPropertyDescriptor(
                HTMLInputElement.prototype,
                "value"
            )?.set;

            if (setter) {
                setter.call(input, "");
                input.dispatchEvent(new InputEvent("input", {
                    bubbles: true,
                    cancelable: true,
                    inputType: "deleteContentBackward",
                    data: null
                }));

                setter.call(input, text);
            } else {
                input.value = text;
            }

            input.dispatchEvent(new InputEvent("beforeinput", {
                bubbles: true,
                cancelable: true,
                inputType: "insertText",
                data: text
            }));

            input.dispatchEvent(new InputEvent("input", {
                bubbles: true,
                cancelable: true,
                inputType: "insertText",
                data: text
            }));

            input.dispatchEvent(new Event("change", { bubbles: true }));

            input.focus();

            return true;
        }

        if (input.getAttribute("contenteditable") === "true") {
            input.focus();
            input.innerText = text;

            input.dispatchEvent(new InputEvent("input", {
                bubbles: true,
                cancelable: true,
                inputType: "insertText",
                data: text
            }));

            input.dispatchEvent(new Event("change", { bubbles: true }));

            return true;
        }

        return false;
    }

    function pressEnterToSend(input) {
        if (!input) {
            return false;
        }

        input.focus();

        try {
            input.click();
        } catch (error) {
            // ignore
        }

        const root = input.getRootNode ? input.getRootNode() : document;
        const targets = [input, root, document, window].filter(Boolean);

        ["keydown", "keypress", "keyup"].forEach(function (type) {
            targets.forEach(function (target) {
                try {
                    target.dispatchEvent(
                        new KeyboardEvent(type, {
                            bubbles: true,
                            cancelable: true,
                            composed: true,
                            key: "Enter",
                            code: "Enter",
                            keyCode: 13,
                            which: 13
                        })
                    );
                } catch (error) {
                    // ignore
                }
            });
        });

        console.log("[直播回复助手] 已触发键盘发送事件：Enter");

        return true;
    }

    function humanClick(el) {
        if (!el) {
            return false;
        }

        try {
            el.scrollIntoView({
                block: "center",
                inline: "center"
            });
        } catch (error) {
            // ignore
        }

        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;

        ["pointerover", "mouseover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach(function (type) {
            const eventInit = {
                bubbles: true,
                cancelable: true,
                composed: true,
                clientX: x,
                clientY: y,
                view: window
            };

            try {
                if (type.startsWith("pointer")) {
                    el.dispatchEvent(new PointerEvent(type, eventInit));
                } else {
                    el.dispatchEvent(new MouseEvent(type, eventInit));
                }
            } catch (error) {
                // ignore
            }
        });

        try {
            el.click();
        } catch (error) {
            // ignore
        }

        return true;
    }

    function debugInputsAndSendButtons() {
        const roots = getScanRoots();

        roots.forEach(function (root, rootIndex) {
            if (!root || !root.querySelectorAll) {
                return;
            }

            const inputs = Array.from(root.querySelectorAll(INPUT_SELECTOR)).map(function (el, i) {
                return {
                    rootIndex: rootIndex,
                    i: i,
                    tag: el.tagName,
                    type: el.getAttribute("type"),
                    placeholder: el.getAttribute("placeholder"),
                    contenteditable: el.getAttribute("contenteditable"),
                    text: cleanCommentText(el.innerText || el.value || el.textContent || ""),
                    className: String(el.className || ""),
                    rect: el.getBoundingClientRect(),
                    visible: isVisible(el)
                };
            });

            const sends = Array.from(root.querySelectorAll("button,div,span,a"))
                .filter(function (el) {
                    return cleanCommentText(el.innerText || el.textContent || "") === "发送";
                })
                .map(function (el, i) {
                    return {
                        rootIndex: rootIndex,
                        i: i,
                        tag: el.tagName,
                        className: String(el.className || ""),
                        rect: el.getBoundingClientRect(),
                        visible: isVisible(el)
                    };
                });

            console.log("[直播回复助手] 输入框候选 root", rootIndex, inputs);
            console.log("[直播回复助手] 发送按钮候选 root", rootIndex, sends);
        });
    }

    function debugCommentActionButtons() {
        const roots = getScanRoots();

        roots.forEach(function (root, rootIndex) {
            if (!root || !root.querySelectorAll) {
                return;
            }

            const actions = Array.from(
                root.querySelectorAll(
                    ".action-popover__content .action-popover__action-item, " +
                    ".action-popover__action-item, " +
                    "button, div, span, a"
                )
            )
                .filter(function (el) {
                    const text = cleanActionText(el.innerText || el.textContent || "");
                    return ["拉黑", "禁言", "回复", "上墙"].includes(text);
                })
                .map(function (el, i) {
                    return {
                        rootIndex: rootIndex,
                        i: i,
                        tag: el.tagName,
                        text: cleanActionText(el.innerText || el.textContent || ""),
                        rawText: cleanCommentText(el.innerText || el.textContent || ""),
                        className: String(el.className || ""),
                        rect: el.getBoundingClientRect(),
                        visible: isVisible(el),
                        el: el
                    };
                });

            console.log("[直播回复助手] 评论操作按钮候选 root", rootIndex, actions);
        });
    }

    function isOurAutoReplyText(text) {
        const normalized = normalizeText(text);

        if (!normalized) {
            return false;
        }

        return FAQ.some(function (item) {
            const reply = normalizeText(item.reply);

            if (!reply) {
                return false;
            }

            return normalized === reply || normalized.includes(reply.slice(0, 10));
        });
    }

    function sleep(ms) {
        return new Promise(function (resolve) {
            setTimeout(resolve, ms);
        });
    }

    function isVisible(el) {
        if (!el || !el.getBoundingClientRect) {
            return false;
        }

        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);

        return (
            rect.width > 0 &&
            rect.height > 0 &&
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            style.opacity !== "0"
        );
    }

    function updateStatus(text) {
        const status = document.querySelector("#live-reply-assistant-status");

        if (status) {
            status.innerText = text;
        }
    }

    function cleanCommentText(text) {
        return String(text || "")
            .replace(/\n+/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 200);
    }

    function cleanActionText(text) {
        return String(text || "")
            .replace(/\n+/g, " ")
            .replace(/\s+/g, " ")
            .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "")
            .trim();
    }

    function normalizeText(text) {
        return String(text || "")
            .replace(/\s+/g, "")
            .replace(/[，。！？、,.!?？~～]/g, "")
            .trim();
    }

    function hashText(text) {
        let hash = 0;
        const str = String(text);

        for (let i = 0; i < str.length; i++) {
            hash = (hash << 5) - hash + str.charCodeAt(i);
            hash |= 0;
        }

        return String(hash);
    }

    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    async function init() {
        await loadSettings();

        console.log("[直播回复助手] 主页面插件已注入，不会自动扫描");

        setTimeout(function () {
            createPanel();
            setPanelVisible(SHOW_PANEL);
            updateStatus("未监听");

            console.log("[直播回复助手] 已启动。进入直播管理/公屏页面后点击“开始监听”。");
        }, 1500);
    }

    init();

    function initFrameScanner() {
        let frameListening = false;
        let frameTimer = null;
        let frameObserver = null;
        let frameDebounceTimer = null;
        const frameHandledComments = new Set();

        console.log("[直播回复助手] iframe 扫描器已注入", window.location.href);

        window.top.postMessage(
            {
                source: "LIVE_REPLY_ASSISTANT_IFRAME",
                type: "FRAME_STATUS",
                message: "iframe ready",
                href: window.location.href
            },
            "*"
        );

        window.addEventListener("message", function (event) {
            const data = event.data || {};

            if (!data || data.source !== "LIVE_REPLY_ASSISTANT_TOP") {
                return;
            }

            if (data.type === "START_LISTENING") {
                startFrameListening();
            }

            if (data.type === "STOP_LISTENING") {
                stopFrameListening();
            }

            if (data.type === "SCAN_ONCE") {
                scanFrameCommentsOnce();
            }
        });

        function startFrameListening() {
            if (frameListening) {
                return;
            }

            frameListening = true;

            if (!frameObserver && document.body) {
                frameObserver = new MutationObserver(function () {
                    if (!frameListening) {
                        return;
                    }

                    scheduleFrameScan();
                });

                frameObserver.observe(document.body, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                    attributes: true
                });
            }

            if (!frameTimer) {
                frameTimer = setInterval(function () {
                    if (frameListening) {
                        scanFrameCommentsOnce();
                    }
                }, 1500);
            }

            scanFrameCommentsOnce();

            console.log("[直播回复助手] iframe 已开始监听");
        }

        function stopFrameListening() {
            frameListening = false;

            if (frameObserver) {
                frameObserver.disconnect();
                frameObserver = null;
            }

            if (frameTimer) {
                clearInterval(frameTimer);
                frameTimer = null;
            }

            if (frameDebounceTimer) {
                clearTimeout(frameDebounceTimer);
                frameDebounceTimer = null;
            }

            console.log("[直播回复助手] iframe 已停止监听");
        }

        function scheduleFrameScan() {
            if (frameDebounceTimer) {
                return;
            }

            frameDebounceTimer = setTimeout(function () {
                frameDebounceTimer = null;

                if (frameListening) {
                    scanFrameCommentsOnce();
                }
            }, 500);
        }

        function scanFrameCommentsOnce() {
            const nodes = Array.from(document.querySelectorAll(COMMENT_SELECTOR));

            if (!nodes || nodes.length === 0) {
                console.log("[直播回复助手] iframe 未找到评论节点：", COMMENT_SELECTOR);
                return;
            }

            nodes.forEach(function (node) {
                const comment = extractCommentFromFrameNode(node);

                if (!comment) {
                    return;
                }

                const fullText = cleanCommentText(node.innerText || node.textContent || "");
                const key = hashText(fullText || comment);

                if (frameHandledComments.has(key)) {
                    return;
                }

                frameHandledComments.add(key);

                window.top.postMessage(
                    {
                        source: "LIVE_REPLY_ASSISTANT_IFRAME",
                        type: "COMMENT_FOUND",
                        comment: comment
                    },
                    "*"
                );
            });

            if (frameHandledComments.size > 300) {
                frameHandledComments.clear();
            }
        }

        function extractCommentFromFrameNode(node) {
            const fullText = cleanCommentText(node.innerText || node.textContent || "");

            if (!fullText) {
                return "";
            }

            if (isAssistantMessageNode(node)) {
                return "";
            }

            if (isPlatformActivityText(fullText)) {
                return "";
            }

            if (/^通知/.test(fullText) || /^主题/.test(fullText)) {
                return "";
            }

            if (/欢迎来到直播间|禁止未成年人|发现违规行为请及时投诉|理性消费/.test(fullText)) {
                return "";
            }

            let contentNode = null;

            if (node.matches && node.matches(COMMENT_CONTENT_SELECTOR)) {
                contentNode = node;
            } else if (node.querySelector) {
                contentNode = node.querySelector(COMMENT_CONTENT_SELECTOR);
            }

            let text = contentNode
                ? cleanCommentText(contentNode.innerText || contentNode.textContent || "")
                : fullText;

            const colonMatch = text.match(/[:：](.+)$/);
            if (colonMatch && colonMatch[1]) {
                text = cleanCommentText(colonMatch[1]);
            }

            if (isPlatformActivityText(text)) {
                return "";
            }

            return text;
        }
    }
})();