/**
 * Disabled group-chat options feature, kept in one place for reference.
 *
 * TODO: Reimplement group chats. Everything below is commented out from the
 * original options.ts: the groupchat menu cases for the menu dispatcher, the
 * initGroupchatOptions callback registration (and its call site inside
 * initOptions: `// await initGroupchatOptions(bot);`). It relies on direct
 * db access to GroupChat, which the bot no longer has — the new persistent
 * state lives in its own sqlite db (see src/db.ts).
 *
 * The /options command still routes group-chat scopes to the (unimplemented)
 * "groupchat" menu; without the case in the dispatcher those users get the
 * "несуществующее меню" error, exactly as before this file was extracted.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function groupchatOptionsReference() {
  /* Menu cases for the dispatcher:

  // case "groupchat": {
  //   const groupchat = await api.groupchat
  //     .tgid({ id: chat })
  //     .get()
  //     .then((res) => res.data)
  //     .catch(() => null);
  //   if (!groupchat) {
  //     return ctx.api.editMessageText(chat, msgId, newText, {
  //       reply_markup: new InlineKeyboard()
  //         .text("Зарегистрировать чат", "options_groupchat_register")
  //         .row()
  //         .text("Закрыть", "options_groupchat_close"),
  //     });
  //   }
  //   return ctx.api.editMessageText(chat, msgId, newText, {
  //     reply_markup: new InlineKeyboard()
  //       .text(
  //         `Группа: ${groupchat.group?.name ?? "Отсутствует"}`,
  //         "options_groupchat_changegroup",
  //       )
  //       .row()
  //       .text(
  //         `Админ: ${(groupchat.user?.fullname ? getPersonShortname(groupchat.user.fullname) : groupchat.user?.id) ?? "Отсутствует"}`,
  //         "options_groupchat_changeowner",
  //       )
  //       .row()
  //       .text("Отключить чат", "options_groupchat_deregister")
  //       .row()
  //       .text("Закрыть", "options_groupchat_close"),
  //   });
  // }
  // case "groupchat_deregister": {
  //   return ctx.api.editMessageText(chat, msgId, newText, {
  //     reply_markup: new InlineKeyboard()
  //       .text("Да, отключить", "options_groupchat_deregister_confirm")
  //       .row()
  //       .text("Назад", "options_groupchat_menu"),
  //   });
  // }
  // case "groupchat_changeowner": {
  //   return ctx.api.editMessageText(chat, msgId, newText, {
  //     reply_markup: new InlineKeyboard()
  //       .text("Перенять группу", "groupchat_changeowner_confirm")
  //       .row()
  //       .text("Назад", "options_groupchat_menu"),
  //   });
  // }

  Callback registration (was initGroupchatOptions):

  // async function initGroupchatOptions(bot: Bot<Context>) {
  //   bot.callbackQuery("options_groupchat_register", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //     const chat = ctx.chat;
  //     if (!chat) return;
  //     const existing = await db.groupChat.findUnique({
  //       where: { tgId: chat.id },
  //     });
  //     if (existing) return ctx.answerCallbackQuery("Чат уже зарегистрирован");
  //     const user = await db.user.findUnique({
  //       where: { tgId: ctx.from.id },
  //       include: { group: true },
  //     });
  //     await db.groupChat.create({
  //       data: {
  //         tgId: chat.id,
  //         userId: user?.id ?? undefined,
  //         groupId: user?.groupId ?? undefined,
  //       },
  //     });
  //
  //     ctx.session.options.updText = `Чат успешно зарегистрирован${user?.group ? ` с группой '${user.group.name}'` : ``}`;
  //     ctx.session.options.menu = "groupchat";
  //     return updateOptionsMsg(ctx);
  //   });
  //
  //   bot.callbackQuery("options_groupchat_deregister", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //
  //     ctx.session.options.menu = "groupchat_deregister";
  //     return updateOptionsMsg(ctx);
  //   });
  //
  //   bot.callbackQuery("options_groupchat_deregister_confirm", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //     const chat = ctx.chat;
  //     if (!chat) return;
  //     const groupchat = await db.groupChat.findUnique({
  //       where: { tgId: chat.id },
  //     });
  //     if (!groupchat) return ctx.answerCallbackQuery("Чат не зарегистрирован");
  //
  //     await db.groupChat.delete({ where: { id: groupchat.id } });
  //
  //     ctx.session.options.updText = `Чат успешно отключен от бота`;
  //     ctx.session.options.menu = "groupchat";
  //     return updateOptionsMsg(ctx);
  //   });
  //
  //   bot.callbackQuery("options_groupchat_changegroup", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //
  //     return ctx.answerCallbackQuery("На данный момент эта функция недоступна");
  //   });
  //
  //   bot.callbackQuery("options_groupchat_changeowner", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //
  //     ctx.session.options.menu = "groupchat_changeowner";
  //     return updateOptionsMsg(ctx);
  //   });
  //
  //   bot.callbackQuery("groupchat_changeowner_confirm", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //
  //     const user = await db.user.findUnique({ where: { tgId: ctx.from.id } });
  //     if (!user)
  //       return ctx.answerCallbackQuery(
  //         "Вас нет в базе данных, пожалуйста пропишите /start в ЛС с ботом",
  //       );
  //     const chat = ctx.chat;
  //     if (!chat) return;
  //     const groupchat = await db.groupChat.findUnique({
  //       where: { tgId: chat.id },
  //     });
  //     if (!groupchat) return ctx.answerCallbackQuery("Чат не зарегистрирован");
  //     if (groupchat.userId === user.id)
  //       return ctx.answerCallbackQuery(
  //         "Вы уже являетесь администратором этого чата",
  //       );
  //
  //     await db.groupChat.update({
  //       where: { id: groupchat.id },
  //       data: { userId: user.id },
  //     });
  //
  //     ctx.session.options.updText = `Вы успешно переняли админство расписания`;
  //     ctx.session.options.menu = "groupchat";
  //     return updateOptionsMsg(ctx);
  //   });
  //
  //   bot.callbackQuery("options_groupchat_menu", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //     ctx.session.options.menu = "groupchat";
  //     return updateOptionsMsg(ctx);
  //   });
  //
  //   bot.callbackQuery("options_groupchat_close", async (ctx) => {
  //     if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) {
  //       const member = await ctx.api.getChatMember(ctx.chat!.id, ctx.from.id);
  //       if (member.status !== "administrator" && member.status !== "creator") {
  //         return ctx.answerCallbackQuery(
  //           "Только администраторы могут использовать эти настройки",
  //         );
  //       }
  //     }
  //     const target =
  //       ctx.session.options.message || ctx.callbackQuery.message?.message_id;
  //     try {
  //       if (target && ctx.chat) await ctx.api.deleteMessage(ctx.chat.id, target);
  //     } catch {
  //       await ctx.reply(
  //         `Произошла ошибка при попытке удалить сообщение. Сообщения отправленные ранее чем 48 часов назад не могут быть удалены ботом.`,
  //       );
  //     }
  //     ctx.session.options.message = 0;
  //   });
  // }
  */
}
