package io.github.russell0123.calendar;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StrikethroughSpan;
import android.text.style.StyleSpan;
import android.util.TypedValue;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/**
 * 桌面小工具：週行程（週一到週日 × 時間軸），跟 App 裡的週行程一樣。
 * 課程與有時間的任務依時間畫成方塊（白底＋左邊標籤顏色），時間重疊的並排。
 * 資料跟月曆小工具共用（App 透過 WidgetBridgePlugin 存進 SharedPreferences 的 week 欄位）。
 * 方塊高度要依小工具實際高度計算，需要 Android 12 以上（setViewLayoutHeight）。
 */
public class WeekWidget extends AppWidgetProvider {
    static final String KEY_OFFSET = "week_offset";
    private static final String ACTION_PREV = "io.github.russell0123.calendar.WEEK_PREV";
    private static final String ACTION_NEXT = "io.github.russell0123.calendar.WEEK_NEXT";
    private static final String ACTION_TODAY = "io.github.russell0123.calendar.WEEK_TODAY";
    private static final String[] WEEK = {"日", "一", "二", "三", "四", "五", "六"};

    /** 一個方塊：一天裡的 a–b 分鐘 */
    private static class Seg {
        int a, b, lane, lanes;
        String title, bar;
        boolean done;
    }

    static void refreshAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        for (int id : m.getAppWidgetIds(new ComponentName(ctx, WeekWidget.class))) m.updateAppWidget(id, build(ctx, m, id));
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, build(ctx, m, id));
    }

    // 使用者調整小工具大小：時間軸跟著重新計算
    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager m, int id, Bundle options) {
        m.updateAppWidget(id, build(ctx, m, id));
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        String a = intent.getAction();
        if (a == null) return;
        SharedPreferences p = ctx.getSharedPreferences(CalendarWidget.PREFS, Context.MODE_PRIVATE);
        int off = p.getInt(KEY_OFFSET, 0);
        if (ACTION_PREV.equals(a)) off--;
        else if (ACTION_NEXT.equals(a)) off++;
        else if (ACTION_TODAY.equals(a)) off = 0;
        else return;
        p.edit().putInt(KEY_OFFSET, off).apply();
        refreshAll(ctx);
    }

    private static PendingIntent broadcast(Context ctx, String action, int req) {
        Intent i = new Intent(ctx, WeekWidget.class).setAction(action);
        return PendingIntent.getBroadcast(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 點小工具：打開 App 的週行程那一週（catlandar://schedule?d=…） */
    private static PendingIntent openSchedule(Context ctx, String day, int req) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("catlandar://schedule?d=" + day), ctx, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String key(Calendar c) {
        return String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    private static int css(String s, int fallback) {
        try {
            if (s == null || !s.startsWith("#")) return fallback;
            long v = Long.parseLong(s.substring(1), 16);
            if (s.length() == 7) return (int) (0xFF000000L | v);
            if (s.length() == 9) return (int) (((v & 0xFF) << 24) | (v >>> 8));
        } catch (Exception ignored) { }
        return fallback;
    }

    private static void height(RemoteViews v, int id, float dp) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) v.setViewLayoutHeight(id, Math.max(0f, dp), TypedValue.COMPLEX_UNIT_DIP);
    }

    static RemoteViews build(Context ctx, AppWidgetManager m, int widgetId) {
        String pkg = ctx.getPackageName();
        SharedPreferences p = ctx.getSharedPreferences(CalendarWidget.PREFS, Context.MODE_PRIVATE);
        JSONObject data;
        try { data = new JSONObject(p.getString(CalendarWidget.KEY_DATA, "{}")); } catch (Exception e) { data = new JSONObject(); }
        boolean neon = data.optBoolean("neon", false);
        JSONObject week = data.optJSONObject("week");
        JSONObject timed = week != null ? week.optJSONObject("timed") : null;
        JSONArray courses = week != null ? week.optJSONArray("courses") : null;

        // 跟 App 的主題一致（只有淺色）
        int bg = neon ? 0xF2FFFFFF : 0xF2F1EDE4;
        int paper = neon ? 0xFFF4F6F4 : 0xFFFAF8F3;
        int ink = 0xFF2B2A27, muted = 0xFF8B8579;
        int todayColor = neon ? 0xFF1F9E37 : 0xFFB0683A;
        int todayTint = neon ? 0x143DFF5C : 0x14B0683A;

        // 這一週的週一
        Calendar now = Calendar.getInstance();
        String todayKey = key(now);
        Calendar mon = (Calendar) now.clone();
        mon.add(Calendar.DAY_OF_MONTH, -((mon.get(Calendar.DAY_OF_WEEK) + 5) % 7));
        mon.add(Calendar.DAY_OF_MONTH, 7 * p.getInt(KEY_OFFSET, 0));

        // 每天的方塊：有時間的任務＋那天星期幾的課
        List<List<Seg>> days = new ArrayList<>();
        String[] keys = new String[7];
        int minH = 8, maxH = 22; // 至少顯示 8–22 點，有更早或更晚的就延伸
        Calendar c = (Calendar) mon.clone();
        for (int i = 0; i < 7; i++) {
            keys[i] = key(c);
            List<Seg> list = new ArrayList<>();
            JSONArray ts = timed != null ? timed.optJSONArray(keys[i]) : null;
            if (ts != null) for (int k = 0; k < ts.length(); k++) {
                JSONArray e = ts.optJSONArray(k);
                if (e == null) continue;
                Seg s = new Seg();
                s.a = e.optInt(0); s.b = e.optInt(1); s.title = e.optString(2); s.bar = e.optString(3); s.done = e.optInt(4) == 1;
                list.add(s);
            }
            int wd = c.get(Calendar.DAY_OF_WEEK) - 1; // 0＝週日
            if (courses != null) for (int k = 0; k < courses.length(); k++) {
                JSONArray e = courses.optJSONArray(k);
                if (e == null || e.optInt(0) != wd) continue;
                Seg s = new Seg();
                s.a = e.optInt(1); s.b = e.optInt(2); s.title = e.optString(3); s.bar = e.optString(4);
                list.add(s);
            }
            for (Seg s : list) { minH = Math.min(minH, s.a / 60); maxH = Math.max(maxH, (s.b + 59) / 60); }
            days.add(list);
            c.add(Calendar.DAY_OF_MONTH, 1);
        }
        int from = Math.max(0, minH) * 60, to = Math.min(24, maxH) * 60;

        // 時間軸的高度：小工具高度扣掉標題列、星期列與邊距
        Bundle opt = m.getAppWidgetOptions(widgetId);
        int hDp = opt != null ? opt.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0) : 0;
        if (hDp <= 0) hDp = 260;
        float bodyDp = Math.max(80, hDp - 16 - 28 - 26 - 4);
        float perMin = bodyDp / (to - from);

        RemoteViews root = new RemoteViews(pkg, R.layout.wkw_root);
        root.setInt(R.id.wkw_root, "setBackgroundColor", bg);
        Calendar sun = (Calendar) mon.clone();
        sun.add(Calendar.DAY_OF_MONTH, 6);
        root.setTextViewText(R.id.wkw_title, (mon.get(Calendar.MONTH) + 1) + "/" + mon.get(Calendar.DAY_OF_MONTH) + " – " + (sun.get(Calendar.MONTH) + 1) + "/" + sun.get(Calendar.DAY_OF_MONTH));
        root.setTextColor(R.id.wkw_title, ink);
        root.setTextColor(R.id.wkw_prev, muted);
        root.setTextColor(R.id.wkw_next, muted);
        root.setTextColor(R.id.wkw_today, muted);
        root.setOnClickPendingIntent(R.id.wkw_title, openSchedule(ctx, keys[0], 200));
        root.setOnClickPendingIntent(R.id.wkw_prev, broadcast(ctx, ACTION_PREV, 201));
        root.setOnClickPendingIntent(R.id.wkw_next, broadcast(ctx, ACTION_NEXT, 202));
        root.setOnClickPendingIntent(R.id.wkw_today, broadcast(ctx, ACTION_TODAY, 203));

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            root.setTextViewText(R.id.wkw_title, "週行程小工具需要 Android 12 以上");
            return root;
        }

        // 星期列
        root.removeAllViews(R.id.wkw_days);
        root.addView(R.id.wkw_days, new RemoteViews(pkg, R.layout.wkw_corner));
        for (int i = 0; i < 7; i++) {
            RemoteViews dh = new RemoteViews(pkg, R.layout.wkw_dayhead);
            boolean isToday = keys[i].equals(todayKey);
            String wd = WEEK[(i + 1) % 7];
            SpannableString txt = new SpannableString(wd + "\n" + Integer.parseInt(keys[i].substring(5, 7)) + "/" + Integer.parseInt(keys[i].substring(8)));
            txt.setSpan(new StyleSpan(Typeface.BOLD), 0, wd.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            dh.setTextViewText(R.id.wkw_dh, txt);
            dh.setTextColor(R.id.wkw_dh, isToday ? todayColor : ink);
            root.addView(R.id.wkw_days, dh);
        }

        // 左邊時刻
        root.removeAllViews(R.id.wkw_body);
        RemoteViews hours = new RemoteViews(pkg, R.layout.wkw_hours);
        for (int t = from; t < to; t += 60) {
            RemoteViews lbl = new RemoteViews(pkg, R.layout.wkw_label);
            lbl.setTextViewText(R.id.wkw_lbl, String.valueOf(t / 60));
            lbl.setTextColor(R.id.wkw_lbl, muted);
            height(lbl, R.id.wkw_lbl, 60 * perMin);
            hours.addView(R.id.wkw_hours, lbl);
        }
        root.addView(R.id.wkw_body, hours);

        // 七天
        for (int i = 0; i < 7; i++) {
            RemoteViews day = new RemoteViews(pkg, R.layout.wkw_day);
            if (keys[i].equals(todayKey)) day.setInt(R.id.wkw_day, "setBackgroundColor", todayTint);
            for (int t = from; t < to; t += 60) {
                RemoteViews line = new RemoteViews(pkg, R.layout.wkw_line);
                height(line, R.id.wkw_line, 60 * perMin);
                day.addView(R.id.wkw_lines, line);
            }
            addBlocks(pkg, day, days.get(i), from, to, perMin, paper, ink, muted);
            day.setOnClickPendingIntent(R.id.wkw_day, openSchedule(ctx, keys[i], 210 + i));
            root.addView(R.id.wkw_body, day);
        }
        return root;
    }

    /** 把一天的方塊依時間排進去：互相重疊的一群並排成幾欄 */
    private static void addBlocks(String pkg, RemoteViews day, List<Seg> list, int from, int to, float perMin, int paper, int ink, int muted) {
        List<Seg> segs = new ArrayList<>();
        for (Seg s : list) {
            s.a = Math.max(s.a, from); s.b = Math.min(s.b, to);
            if (s.b > s.a) segs.add(s);
        }
        segs.sort((x, y) -> x.a != y.a ? x.a - y.a : y.b - x.b);
        int cursor = from;
        int i = 0;
        while (i < segs.size()) {
            // 收集一群互相重疊的
            List<Seg> group = new ArrayList<>();
            int end = segs.get(i).b;
            group.add(segs.get(i++));
            while (i < segs.size() && segs.get(i).a < end) { end = Math.max(end, segs.get(i).b); group.add(segs.get(i++)); }
            int start = group.get(0).a;
            addSpace(pkg, day, R.id.wkw_blocks, (start - cursor) * perMin);
            if (group.size() == 1) {
                day.addView(R.id.wkw_blocks, block(pkg, group.get(0), perMin, paper, ink, muted));
                addSpace(pkg, day, R.id.wkw_blocks, 1); // 方塊少畫 1dp 留縫，這裡補回來，後面的位置才不會往上偏
            } else {
                // 分欄：每個方塊放進第一個沒有撞到的欄
                List<List<Seg>> lanes = new ArrayList<>();
                for (Seg s : group) {
                    List<Seg> lane = null;
                    for (List<Seg> l : lanes) if (l.get(l.size() - 1).b <= s.a) { lane = l; break; }
                    if (lane == null) { lane = new ArrayList<>(); lanes.add(lane); }
                    lane.add(s);
                }
                RemoteViews row = new RemoteViews(pkg, R.layout.wkw_lanes);
                height(row, R.id.wkw_lanes, (end - start) * perMin);
                for (List<Seg> l : lanes) {
                    RemoteViews col = new RemoteViews(pkg, R.layout.wkw_lane);
                    int cur = start;
                    for (Seg s : l) {
                        addSpace(pkg, col, R.id.wkw_lane, (s.a - cur) * perMin);
                        col.addView(R.id.wkw_lane, block(pkg, s, perMin, paper, ink, muted));
                        addSpace(pkg, col, R.id.wkw_lane, 1);
                        cur = s.b;
                    }
                    row.addView(R.id.wkw_lanes, col);
                }
                day.addView(R.id.wkw_blocks, row);
            }
            cursor = end;
        }
    }

    private static void addSpace(String pkg, RemoteViews parent, int parentId, float dp) {
        if (dp <= 0) return;
        RemoteViews sp = new RemoteViews(pkg, R.layout.wkw_space);
        height(sp, R.id.wkw_sp, dp);
        parent.addView(parentId, sp);
    }

    private static RemoteViews block(String pkg, Seg s, float perMin, int paper, int ink, int muted) {
        RemoteViews b = new RemoteViews(pkg, R.layout.wkw_block);
        height(b, R.id.wkw_blk, Math.max(10, (s.b - s.a) * perMin - 1));
        b.setInt(R.id.wkw_blk, "setBackgroundColor", paper);
        b.setInt(R.id.wkw_bar, "setBackgroundColor", css(s.bar, ink));
        SpannableString t = new SpannableString(s.title);
        if (s.done) t.setSpan(new StrikethroughSpan(), 0, t.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        b.setTextViewText(R.id.wkw_txt, t);
        b.setTextColor(R.id.wkw_txt, s.done ? muted : ink);
        return b;
    }
}
