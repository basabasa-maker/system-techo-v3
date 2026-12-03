// tabs.js - タブの入口を登録する。入力中・取得中の状態は各機能が管理する。
import { renderTaskTab, pullAndRender as pullTask } from "./task.js";
import { renderDailyTab, pullAndRender as pullDaily } from "./daily.js";
import { renderMemoTab, pullAndRender as pullMemo, disposeMemoTab } from "./memo.js";
import { renderHabitTab, pullAndRender as pullHabit, resumeHealthSync, disposeHabitTab } from "./habit.js";
import { renderMealTab, pullAndRender as pullMeal } from "./meal.js";
import { daysAgoYmd } from "./date-util.js";
import { renderGoalsTab, pullAndRender as pullGoals, disposeGoalsTab } from "./goals.js";

import { renderShoppingTab, pullAndRender as pullShopping, disposeShoppingTab } from "./shopping.js";

import { renderSketchTab, pullSketch, disposeSketchTab, renderHandwritingTab, pullHandwriting, disposeHandwritingTab } from "./ink.js";

import { renderWeeklyTab, pullAndRender as pullWeekly, disposeWeeklyTab } from "./weekly.js";

export const DEFAULT_TAB = "task";

// 上のボタンの表示順は index.html で決める。
// 習慣・食事・メモは render 内で取得するため、quietSync を重ねて呼ばない。
export const TAB_DEFINITIONS = Object.freeze({
  daily: {
    render: renderDailyTab,
    refresh: () => pullDaily(),
    quietSync: () => pullDaily(true),
  },
  weekly: { render: renderWeeklyTab, refresh: () => pullWeekly(), dispose: disposeWeeklyTab },
  task: {
    render: renderTaskTab,
    refresh: () => pullTask(daysAgoYmd(30)),
    quietSync: () => pullTask(daysAgoYmd(30), true),
  },
  habit: { render: renderHabitTab, refresh: () => pullHabit(), resume: resumeHealthSync, dispose: disposeHabitTab },
  meal: { render: renderMealTab, refresh: () => pullMeal() },
  memo: { render: renderMemoTab, refresh: () => pullMemo(), dispose: disposeMemoTab },
  shopping: { render: renderShoppingTab, refresh: () => pullShopping(), dispose: disposeShoppingTab },
  sketch: { render: renderSketchTab, refresh: pullSketch, dispose: disposeSketchTab },
  handwriting: { render: renderHandwritingTab, refresh: pullHandwriting, dispose: disposeHandwritingTab },
  goals: { render: renderGoalsTab, refresh: () => pullGoals(), dispose: disposeGoalsTab },
});
