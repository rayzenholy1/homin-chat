using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Homin;

public record Credentials(string? Name, string? Password);

public static class Accounts
{
    public static int CurrentId(this ClaimsPrincipal principal) =>
        int.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public static async Task<IResult> Register(Credentials input, ChatDb db,
        IPasswordHasher<User> hasher, HttpContext context)
    {
        if (!Regex.IsMatch(input.Name ?? "", @"\A[a-zA-Z0-9_]{3,24}\z"))
            return Results.BadRequest(new { error = "Логін має містити 3–24 латинські літери, цифри або _." });
        if (input.Password is not { Length: >= 8 and <= 128 })
            return Results.BadRequest(new { error = "Пароль має містити 8–128 символів." });

        var name = input.Name!.ToLowerInvariant();
        if (await db.Users.AnyAsync(u => u.Name == name))
            return Results.Conflict(new { error = "Логін уже зайнятий." });

        var user = new User { Name = name };
        user.PasswordHash = hasher.HashPassword(user, input.Password);
        db.Users.Add(user);
        try
        {
            await db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (ex.InnerException is SqliteException { SqliteExtendedErrorCode: 2067 })
        {
            return Results.Conflict(new { error = "Логін уже зайнятий." });
        }
        return await SignIn(context, user);
    }

    public static async Task<IResult> Login(Credentials input, ChatDb db,
        IPasswordHasher<User> hasher, HttpContext context)
    {
        var name = input.Name?.ToLowerInvariant();
        var user = await db.Users.SingleOrDefaultAsync(u => u.Name == name);
        if (user == null || input.Password is not { Length: >= 8 and <= 128 } ||
            hasher.VerifyHashedPassword(user, user.PasswordHash, input.Password) == PasswordVerificationResult.Failed)
            return Results.Json(new { error = "Неправильний логін або пароль." }, statusCode: 401);

        return await SignIn(context, user);
    }

    private static async Task<IResult> SignIn(HttpContext context, User user)
    {
        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(ClaimTypes.Name, user.Name)
        }, CookieAuthenticationDefaults.AuthenticationScheme);
        await context.SignInAsync(new ClaimsPrincipal(identity));
        return Results.Ok(new { });
    }
}
