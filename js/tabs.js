import {renderJournalTab, refreshJournalTab, disposeJournalTab} from './journal/ui.js';
// tabs.js - タブの入口を登録する。入力中・取得中の状態は各機能が管理する。
import { renderTaskWorkspace, refreshTaskWorkspace, disposeTaskWorkspace, refreshTaskWorkspaceFromCache } from "./task-workspace.js";
import { renderMemoWorkspace, refreshMemoWorkspace, disposeMemoWorkspace, refreshMemoWorkspaceFromCache } from "./memo-workspace.js";
import { renderHabitTab, pullAndRender as pullHabit, resumeHealthSync, disposeHabitTab, refreshHabitFromCache } from "./habit.js";
import { renderMealTab, pullAndRender as pullMeal, refreshMealFromCache } from "./meal.js";
import { renderGoalsTab, pullAndRender as pullGoals, disposeGoalsTab, refreshGoalsFromCache } from "./goals.js";

import { renderWeeklyTab, pullAndRender as pullWeekly, disposeWeeklyTab, refreshWeeklyFromCache } from "./weekly.js";

export const DEFAULT_TAB = "task";

// 上のボタンの表示順は index.html で決める。
// 習慣・食事・メモは render 内で取得するため、quietSync を重ねて呼ばない。
export const TAB_DEFINITIONS = Object.freeze({
  calendar: { render: renderWeeklyTab, refresh: () => pullWeekly(), dispose: disposeWeeklyTab, localRefresh: refreshWeeklyFromCache },
  task: { render: renderTaskWorkspace, refresh: refreshTaskWorkspace, dispose: disposeTaskWorkspace, localRefresh: refreshTaskWorkspaceFromCache },
  habit: { render: renderHabitTab, refresh: () => pullHabit(), resume: resumeHealthSync, dispose: disposeHabitTab, localRefresh: refreshHabitFromCache },
  meal: { render: renderMealTab, refresh: () => pullMeal(), localRefresh: refreshMealFromCache },
  memo: { render: renderMemoWorkspace, refresh: refreshMemoWorkspace, dispose: disposeMemoWorkspace, localRefresh: refreshMemoWorkspaceFromCache },
  journaling: {render:renderJournalTab, refresh:refreshJournalTab, dispose:disposeJournalTab, localRefresh:refreshJournalTab},
  goals: { render: renderGoalsTab, refresh: () => pullGoals(), dispose: disposeGoalsTab, localRefresh: refreshGoalsFromCache },
});
