using System.Security.Claims;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Homin;

public sealed class ChatHub : Hub { }

public record NewRoom(int[]? Users, string? Title);
public record NewMessage(string? Body);

public static class Conversations
{
    public static async Task<IResult> State(ClaimsPrincipal user, ChatDb db)
    {
        var id = user.CurrentId();
        var rooms = await db.ForUser(id)
            .OrderByDescending(room => room.Messages.Max(m => (int?)m.Id))
            .ThenByDescending(room => room.Id)
            .Select(room => new
            {
                room.Id,
                room.Title,
                People = string.Join(", ", room.Members.Where(u => u.Id != id)
                    .OrderBy(u => u.Name).Select(u => u.Name)),
                Preview = room.Messages.OrderByDescending(m => m.Id)
                    .Select(m => m.Body).FirstOrDefault()
            })
            .ToListAsync();

        var me = new { Id = id, user.Identity!.Name };
        return Results.Ok(new { me, rooms });
    }

    public static async Task<IResult> Create(NewRoom input, ClaimsPrincipal user, ChatDb db,
        IHubContext<ChatHub> hub)
    {
        if (input.Users is not { Length: > 0 and <= 50 })
            return Results.BadRequest(new { error = "Оберіть учасників." });

        var ids = input.Users.Append(user.CurrentId()).Distinct().Order().ToArray();
        var title = input.Title?.Trim();
        if (ids.Length < 2 || (title == null && ids.Length != 2))
            return Results.BadRequest(new { error = "Перевірте учасників." });
        if (title is { Length: 0 or > 60 })
            return Results.BadRequest(new { error = "Вкажіть назву групи до 60 символів." });

        // Одна пара користувачів має один чат незалежно від того, хто почав розмову.
        string? key = null;
        if (title == null)
        {
            key = string.Join(":", ids);
            var existing = await db.Rooms.SingleOrDefaultAsync(r => r.DirectKey == key);
            if (existing != null) return Results.Ok(new { existing.Id });
        }

        var members = await db.Users.Where(u => ids.Contains(u.Id)).ToListAsync();
        if (members.Count != ids.Length)
            return Results.BadRequest(new { error = "Користувача не знайдено." });

        var room = new Room { Title = title, DirectKey = key, Members = members };
        db.Rooms.Add(room);
        try
        {
            await db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (key != null &&
            ex.InnerException is SqliteException { SqliteExtendedErrorCode: 2067 })
        {
            var id = await db.Rooms.Where(r => r.DirectKey == key).Select(r => r.Id).SingleAsync();
            return Results.Ok(new { id });
        }
        await Notify(hub, ids);
        return Results.Ok(new { room.Id });
    }

    public static async Task<IResult> History(int room, ClaimsPrincipal user, ChatDb db, int after = 0)
    {
        if (!await db.ForUser(user.CurrentId()).AnyAsync(r => r.Id == room))
            return Denied();

        var messages = await db.Messages.Where(m => m.RoomId == room && m.Id > after)
            .OrderBy(m => m.Id).Take(200)
            .Select(m => new { m.Id, m.Author.Name, m.Body, m.Sent }).ToListAsync();
        return Results.Ok(messages);
    }

    public static async Task<IResult> Send(int room, NewMessage input, ClaimsPrincipal user,
        ChatDb db, IHubContext<ChatHub> hub)
    {
        if (string.IsNullOrWhiteSpace(input.Body) || input.Body.Length > 4000)
            return Results.BadRequest(new { error = "Введіть від 1 до 4000 символів." });

        var author = user.CurrentId();
        var ids = await db.ForUser(author).Where(r => r.Id == room)
            .SelectMany(r => r.Members).Select(u => u.Id).ToArrayAsync();
        if (ids.Length == 0) return Denied();

        db.Messages.Add(new Message { AuthorId = author, RoomId = room, Body = input.Body.Trim() });
        await db.SaveChangesAsync();
        await Notify(hub, ids);
        return Results.Ok(new { });
    }

    private static Task Notify(IHubContext<ChatHub> hub, IEnumerable<int> ids) =>
        hub.Clients.Users(ids.Select(id => id.ToString()).ToArray()).SendAsync("Changed");

    private static IResult Denied() =>
        Results.Json(new { error = "Чат недоступний." }, statusCode: 403);
}
