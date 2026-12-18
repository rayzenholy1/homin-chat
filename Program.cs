using System.Security.Claims;
using Homin;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddDbContext<ChatDb>(options =>
    options.UseSqlite(builder.Configuration.GetConnectionString("Chat") ?? "Data Source=homin.db"));
builder.Services.AddScoped<IPasswordHasher<User>, PasswordHasher<User>>();
builder.Services.AddSignalR();
builder.Services.AddAuthorization();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "Homin.Session";
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.ExpireTimeSpan = TimeSpan.FromHours(24);
        options.Events.OnRedirectToLogin = context =>
        {
            context.Response.StatusCode = 401;
            return context.Response.WriteAsJsonAsync(new { error = "Увійдіть до облікового запису." });
        };
    });

var app = builder.Build();
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<ChatDb>();
    await db.Database.EnsureCreatedAsync();
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();
app.MapPost("/register", Accounts.Register);
app.MapPost("/login", Accounts.Login);
app.MapPost("/logout", async (HttpContext context) =>
{
    await context.SignOutAsync();
    return Results.Ok(new { });
});

var api = app.MapGroup("").RequireAuthorization();
api.MapGet("/state", Conversations.State);
api.MapGet("/users", (ChatDb db, ClaimsPrincipal user) =>
    db.Users.Where(u => u.Id != user.CurrentId()).OrderBy(u => u.Name)
        .Select(u => new { u.Id, u.Name }).ToListAsync());
api.MapPost("/rooms", Conversations.Create);
api.MapGet("/messages/{room:int}", Conversations.History);
api.MapPost("/messages/{room:int}", Conversations.Send);
api.MapHub<ChatHub>("/chat", options => options.CloseOnAuthenticationExpiration = true);
app.Run();
