"""Builds the FastAPI app from the route modules."""
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.routes import adjust, backup, batches, branches, company, courses, enquiries, enroll, payments, reports, students, users

app = FastAPI(title="Institute fee manager API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

for module in (users, courses, branches, batches, enroll, payments, adjust, students, reports, backup, company, enquiries):
    app.include_router(module.router)
